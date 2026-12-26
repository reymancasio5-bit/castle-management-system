import assert from "node:assert/strict";
import test from "node:test";
import { voiceWave } from "../src/components/messenger/recording-voices";
import { recordingVoices, transcribeVoices } from "../src/lib/server/recording-voices";

const people = [{ id: "host", name: "René" }, { id: "guest", name: "李明" }];

test("speaker labels stay with overlapping turns when the second transcription finishes first", async () => {
  const form = new FormData();
  form.set("voices", JSON.stringify([{ speaker: "guest", startMs: 61_125 }, { speaker: "self", startMs: 61_020 }]));
  for (const value of [2, 1]) form.append("voice", voiceWave([new Int16Array(8000).fill(value)]), "speech.wav");
  const voices = await recordingVoices(form, "host", people);
  const ready = Promise.withResolvers<void>();
  const result = await transcribeVoices(voices, async audio => {
    const sample = new DataView(await audio.arrayBuffer()).getInt16(44, true);
    if (sample === 1) {
      await ready.promise;
      return "Which\nday?";
    }
    ready.resolve();
    return "周五。";
  }, new AbortController().signal);
  assert.equal(result, "[01:01] René: Which day?\n[01:01] 李明: 周五。");
});

test("a failed transcription cancels active clips and leaves queued clips unsent", async () => {
  const voices = Array.from({ length: 12 }, (_, startMs) => ({ name: "Pat", startMs, audio: new Blob(["clip"]) }));
  let started = 0, aborted = 0;
  const failure = new Error("Transcription unavailable");
  await assert.rejects(transcribeVoices(voices, async (_audio, signal) => {
    if (++started === 1) throw failure;
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    aborted++;
    return "";
  }, new AbortController().signal), failure);
  assert.equal(started, 4);
  assert.equal(aborted, 3);
});

test("speaker metadata cannot supply names, extra voices or malformed audio", async () => {
  const form = new FormData();
  const clip = { speaker: "self", startMs: 0 };
  form.set("voices", JSON.stringify([clip]));
  const rejected = () => assert.rejects(recordingVoices(form, "host", people), { code: "RECORDING_FORMAT" });
  await rejected();
  form.append("voice", new Blob([new Uint8Array(200)], { type: "audio/wav" }));
  await rejected();
  form.set("voice", voiceWave([new Int16Array(8000)]));
  form.set("voices", JSON.stringify([{ ...clip, name: "Other" }]));
  await rejected();
  form.set("voices", "[]");
  await rejected();
});
