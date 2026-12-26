import { z } from "zod";
import { CastleError } from "../domain";

const metadata = z.array(z.strictObject({
  speaker: z.string().min(1).max(120),
  startMs: z.number().int().min(0).max(300_000),
})).max(100);

type Voice = { name: string; startMs: number; audio: Blob };
const invalid = () => new CastleError("Invalid speaker audio for this recording.", "RECORDING_FORMAT", 422);

// Only accept the recorder's uncompressed, mono 16 kHz PCM format.
async function validateWav(file: FormDataEntryValue) {
  if (typeof file === "string" || file.type !== "audio/wav" || file.size <= 44 || file.size % 2) throw invalid();
  const header = Buffer.from(await file.slice(0, 44).arrayBuffer());
  if (header.toString("ascii", 0, 4) !== "RIFF" || header.readUInt32LE(4) !== file.size - 8 ||
      header.toString("ascii", 8, 16) !== "WAVEfmt " || header.readUInt32LE(16) !== 16 ||
      header.readUInt16LE(20) !== 1 || header.readUInt16LE(22) !== 1 || header.readUInt32LE(24) !== 16_000 ||
      header.readUInt16LE(34) !== 16 || header.toString("ascii", 36, 40) !== "data" ||
      header.readUInt32LE(40) !== file.size - 44) throw invalid();
  return file;
}

export async function recordingVoices(form: FormData, owner: string, roster: { id: string; name: string }[]) {
  const encoded = form.get("voices");
  const files = form.getAll("voice");
  if (typeof encoded !== "string" || encoded.length > 24_000) throw invalid();
  let data: unknown;
  try { data = JSON.parse(encoded); } catch { throw invalid(); }
  const clips = metadata.safeParse(data);
  if (!clips.success || clips.data.length !== files.length) throw invalid();
  // Use the captured roster, never a display name supplied with the upload.
  const voices = await Promise.all(clips.data.map(async ({ speaker, startMs }, index) => {
    const person = roster.find(p => p.id === (speaker === "self" ? owner : speaker));
    if (!person) throw invalid();
    return { name: person.name.replace(/\s+/g, " ").trim(), startMs, audio: await validateWav(files[index]) };
  }));
  return voices.sort((a, b) => a.startMs - b.startMs);
}

export async function transcribeVoices(voices: Voice[], transcribe: (audio: Blob, signal: AbortSignal) => Promise<string>,
  requestSignal: AbortSignal) {
  const lines: string[] = [];
  const remaining = voices.entries();
  const cancel = new AbortController();
  const signal = AbortSignal.any([requestSignal, cancel.signal, AbortSignal.timeout(200_000)]);
  async function worker() {
    for (const [index, { name, startMs, audio }] of remaining) {
      if (signal.aborted) return;
      const speech = (await transcribe(audio, signal)).replace(/\s+/g, " ").trim();
      if (!speech) continue;
      const seconds = Math.floor(startMs / 1000);
      const stamp = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
      lines[index] = `[${stamp}] ${name}: ${speech}`;
    }
  }
  // Stop the other workers on the first failure. Do not release the upload
  // for retry while a worker could still be dispatching paid requests.
  const workers = Array.from({ length: Math.min(4, voices.length) }, () =>
    worker().catch(error => cancel.abort(error)));
  await Promise.all(workers);
  if (cancel.signal.aborted) throw cancel.signal.reason;
  if (signal.aborted) throw new CastleError("Transcription timed out. Try again.", "AI_TIMEOUT", 504);
  return lines.filter(Boolean).join("\n");
}
