import "server-only";
import { z } from "zod";
import { CastleError } from "../domain";
import { providerFailure } from "./ai-failure";
import { openAICredential } from "./openai";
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

const transcription = z.object({ text: z.string().max(100_000).optional(), error: z.unknown().optional() });

export async function transcribeRecording(audio: Blob): Promise<string> {
  if (!audio.size || !["audio/webm", "audio/mp4"].includes(audio.type)) {
    throw new CastleError("The recorded audio format is unsupported.", "RECORDING_FORMAT", 422);
  }
  const key = await openAICredential();
  const body = new FormData();
  body.set("model", "gpt-transcribe");
  // Keep images, participant identities and meeting titles out of the request.
  body.set("file", audio, audio.type === "audio/mp4" ? "audio.mp4" : "audio.webm");
  const timeout = AbortSignal.timeout(60_000);
  let response: Response;
  let data: unknown;
  try {
    response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST", body, cache: "no-store", redirect: "error",
      headers: { Authorization: "Bearer " + key }, signal: timeout,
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
  return result.text.trim() || "[No speech detected in this part.]";
}

type RecordingEmail = {
  recipients: string[];
  video: Blob;
  transcript: string;
  part: number;
  startedAt: number;
};

export async function emailRecording({ recipients, video, transcript, part, startedAt }: RecordingEmail) {
  if (!video.size || !["video/webm", "video/mp4"].includes(video.type)) {
    throw new CastleError("The recorded video format is unsupported.", "RECORDING_FORMAT", 422);
  }
  const { transport, from } = createCastleMailer(emailUnavailable, 30_000);
  const date = new Date(startedAt).toISOString().slice(0, 19);
  const stamp = date.replace("T", " ") + " UTC";
  const number = String(part).padStart(3, "0");
  const filename = "Castle-" + date.replaceAll(":", "-") + "Z-part-" + number;
  const extension = video.type === "video/mp4" ? ".mp4" : ".webm";
  const attachments = [
    { filename: filename + extension, contentType: video.type, content: Buffer.from(await video.arrayBuffer()) },
    { filename: filename + ".txt", contentType: "text/plain; charset=utf-8", content: Buffer.from(transcript, "utf8") },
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
          text: [
            "Your Castle meeting recording started at " + stamp + ".",
            "Part " + number + " includes the video with audio and a text transcript.",
            "AI transcripts can contain errors. Check names, figures and decisions against the recording.",
            "Please keep these files private.",
          ].join("\n\n"),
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
