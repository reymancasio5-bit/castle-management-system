import "server-only";
import { z } from "zod";
import { CastleError } from "../domain";
import { providerFailure } from "./ai-failure";
import { generateAnswer, openAICredential } from "./openai";
import { createCastleMailer } from "./password-mail";

const emailUnavailable = () => new CastleError(
  "Recording email is unavailable. Ask an administrator to check the SMTP settings.",
  "RECORDING_EMAIL_UNAVAILABLE", 503,
);

// Verify the transport without sending a message or uploading any media.
export async function checkRecordingDelivery() {
  await openAICredential();
  const { transport } = createCastleMailer(emailUnavailable);
  try {
    await transport.verify();
  } catch {
    throw emailUnavailable();
  }
}

const transcription = z.object({ text: z.string().max(10_000).optional(), error: z.unknown().optional() });
export const noSpeech = "[No speech detected in this part.]";

export async function transcribeVoice(audio: Blob, signal: AbortSignal): Promise<string> {
  const key = await openAICredential();
  const body = new FormData();
  body.set("model", "gpt-transcribe");
  // Keep images, participant identities and meeting titles out of the request.
  body.set("file", audio, "speech.wav");
  const timeout = AbortSignal.timeout(60_000);
  let response: Response;
  let data: unknown;
  try {
    response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST", body, cache: "no-store", redirect: "error",
      headers: { Authorization: "Bearer " + key }, signal: AbortSignal.any([signal, timeout]),
    });
    data = await response.json().catch(() => null);
  } catch {
    throw providerFailure(timeout.aborted ? 504 : 502, null);
  }
  const result = transcription.safeParse(data).data;
  if (!response.ok || result?.error) {
    const failure = providerFailure(response.status, result?.error);
    if (failure.code === "AI_MODEL_UNAVAILABLE" || failure.code === "AI_ACCESS_DENIED") {
      throw new CastleError("Ask an administrator to check OpenAI transcription access.", failure.code, 502);
    }
    throw failure;
  }
  if (typeof result?.text !== "string" || result.text.includes(key)) {
    throw new CastleError("OpenAI returned an invalid transcript. Try again.", "AI_INVALID_RESPONSE", 502);
  }
  return result.text.trim();
}

export type RecordingSummary = { text?: string; partial: boolean };

// Split only between speaker turns. Usually the entire call fits in one request.
function* summaryInputs(transcripts: string[]) {
  let input = "";
  for (const part of transcripts) {
    if (part === noSpeech) continue;
    let separator = "\n\n";
    for (const line of part.split("\n")) {
      if (input && input.length + separator.length + line.length > 100_000) {
        yield input;
        input = "";
      }
      input += (input ? separator : "") + line;
      separator = "\n";
    }
  }
  if (input) yield input;
}

export async function summarizeRecording(transcripts: string[], partial: boolean): Promise<RecordingSummary> {
  let text: string | undefined;
  for (const transcript of summaryInputs(transcripts)) {
    try {
      const answer = await generateAnswer({ type: "recording", transcript, previousSummary: text });
      text = answer.text;
    } catch (error) {
      if (!(error instanceof CastleError)) throw error;
      partial = true;
    }
  }
  return { text, partial };
}

function summaryBody({ text, partial }: RecordingSummary) {
  if (!text) return partial
    ? "Castle couldn’t generate an AI summary. You can read the attached transcript."
    : "No speech was detected in the recording.";
  return partial
    ? "Partial AI call summary\n\n" + text + "\n\nCastle couldn’t summarize every part of this recording."
    : "AI call summary\n\n" + text;
}

type RecordingEmail = {
  recipients: string[];
  video: Blob;
  transcript: string;
  combined: boolean;
  summary: RecordingSummary;
  part: number;
  total: number;
  missingMedia: boolean;
  startedAt: number;
};

export async function emailRecording({
  recipients, video, transcript, combined, summary, part, total, missingMedia, startedAt,
}: RecordingEmail) {
  if (!video.size || !["video/webm", "video/mp4"].includes(video.type)) {
    throw new CastleError("The recorded video format is unsupported.", "RECORDING_FORMAT", 422);
  }
  const { transport, from } = createCastleMailer(emailUnavailable, 30_000);
  const date = new Date(startedAt).toISOString().slice(0, 19);
  const stamp = date.replace("T", " ") + " UTC";
  const number = String(part).padStart(3, "0");
  const recording = "Castle-" + date.replaceAll(":", "-") + "Z";
  const filename = recording + "-part-" + number;
  const extension = video.type === "video/mp4" ? ".mp4" : ".webm";
  const text = [
    summaryBody(summary),
    missingMedia && "Some of the recording did not reach Castle. The attached files cover the available portions.",
    total === 1 ? "The video and transcript are attached." : combined
      ? `Attached are video part ${part} of ${total} and the full transcript. Timestamps restart with each video part.`
      : `The attached video and transcript cover part ${part} of ${total}. Each email includes the same call summary.`,
    "Check important details against the recording and keep the files private.",
  ].filter(Boolean).join("\n\n");
  const attachments = [
    { filename: filename + extension, contentType: video.type, content: Buffer.from(await video.arrayBuffer()) },
    { filename: combined ? recording + "-transcript.txt" : filename + ".txt",
      contentType: "text/plain; charset=utf-8", content: Buffer.from(transcript, "utf8") },
  ];
  const queue = new Set(recipients);
  const failed: string[] = [];
  // Share the two buffers across a bounded number of separate, private messages.
  const addresses = queue.values();
  async function send() {
    for (const email of addresses) {
      try {
        const result = await transport.sendMail({
          from: { name: "Castle", address: from },
          to: { name: "", address: email },
          subject: "Castle meeting recording | " + stamp + " | Part " + number,
          text,
          attachments,
        });
        if (result.accepted.length !== 1) failed.push(email);
      } catch {
        // SMTP errors may contain private addresses or content. Retry only failed recipients.
        failed.push(email);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.size) }, send));
  return { failed };
}
