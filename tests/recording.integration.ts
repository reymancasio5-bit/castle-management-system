import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { voiceWave } from "../src/components/messenger/recording-voices";
import { decodeRecordingMail, startRecordingInbox } from "./recording-inbox";

const member = "member@castle.example", lead = "task-lead@castle.example";

// The browser suite covers playback. Here each part carries a distinct marker for byte-for-byte comparisons.
function webm(marker: string) {
  const bytes = Buffer.alloc(600, " ");
  bytes.writeUInt32BE(0x1a45dfa3);
  bytes.write(marker, 4);
  return bytes;
}

type Turn = { speaker: string; startMs: number; speech: string };

export async function verifyRecordingDelivery(origin: string, cookie: string, callId: string, tab: string, peer: string) {
  async function post(input: FormData | { type: string; id?: string }, expectedStatus = 200) {
    const headers = new Headers({ cookie, origin, "X-Castle-Request": "workspace" });
    if (!(input instanceof FormData)) headers.set("Content-Type", "application/json");
    const response = await fetch(origin + "/api/messenger/recording", {
      method: "POST", headers, redirect: "error",
      body: input instanceof FormData ? input : JSON.stringify({ callId, tab, ...input }),
    });
    assert.equal(response.status, expectedStatus, "Recording " + (input instanceof FormData ? "upload" : input.type));
    return response.json();
  }
  async function upload(id: string, part: number, turns: Turn[], expectedStatus = 200) {
    const data = new FormData();
    for (const [key, value] of Object.entries({ callId, id, tab, part })) data.set(key, String(value));
    data.set("video", new Blob([webm("video " + part)], { type: "video/webm" }), "meeting.webm");
    data.set("voices", JSON.stringify(turns.map(({ speaker, startMs }) => ({ speaker, startMs }))));
    for (const { speech } of turns) {
      const samples = new Int16Array(16_000);
      new Uint8Array(samples.buffer).set(new TextEncoder().encode("speech:" + speech));
      data.append("voice", voiceWave([samples]), "voice.wav");
    }
    return post(data, expectedStatus);
  }
  async function finish(id: string, expected: "failed" | "emailed", retry = false) {
    let result = await post({ type: retry ? "retry" : "finish", id });
    for (let i = 0; result.status === "pending" && i < 100; i++) {
      await delay(50);
      result = await post({ type: "finish", id });
    }
    assert.equal(result.status, expected);
  }

  const inbox = await startRecordingInbox({ to: lead, part: 2 });
  try {
    const { id } = await post({ type: "request" });
    const invalid = await upload(id, 1, [{ speaker: randomUUID(), startMs: 0, speech: "Not present." }], 422);
    assert.equal(invalid.error.code, "RECORDING_FORMAT");
    // Files arrive out of order. Keep each clip tied to its speaker while sorting by start time.
    const first = [
      { speaker: peer, startMs: 4250, speech: "Friday works better." },
      { speaker: "self", startMs: 1990, speech: "How about Tuesday?" },
    ];
    const transcripts = [
      "[00:01] Test Analyst: How about Tuesday?\n[00:04] Task Lead: Friday works better.",
      "[00:00] Test Analyst: Friday was confirmed.",
    ];
    await upload(id, 1, first);
    await upload(id, 1, first); // A lost upload acknowledgement must not duplicate the transcript.
    await upload(id, 2, [{ speaker: "self", startMs: 0, speech: "Friday was confirmed." }]);
    assert.equal(inbox.messages.length, 0);
    await post({ type: "stop", id });
    assert.equal(inbox.messages.length, 0);
    await finish(id, "failed");
    const deliveries = () => inbox.messages.map(({ to, raw }) => to + "/" + decodeRecordingMail(raw).part).sort();
    assert.deepEqual(deliveries(), [member + "/1", member + "/2", lead + "/1"]);
    await finish(id, "emailed", true);
    assert.deepEqual(deliveries(), [member + "/1", member + "/2", lead + "/1", lead + "/2"]);
    assert.equal(inbox.messages.at(-1)?.to, lead);
    for (const { raw } of inbox.messages.splice(0)) {
      const { part, video, transcript, text } = decodeRecordingMail(raw);
      assert(video.equals(webm("video " + part)));
      assert.equal(transcript, "Part 1 of 2\n" + transcripts[0] + "\n\nPart 2 of 2\n" + transcripts[1]);
      assert(text.includes("The team chose Friday instead of Tuesday."));
    }

    for (const [sample, expectedBody] of [["Summary outage.", /couldn’t generate an AI summary/i],
      ["", /no speech was detected/i]] as const) {
      const recording = await post({ type: "request" });
      await post({ type: "stop", id: recording.id });
      await upload(recording.id, 1, sample ? [{ speaker: "self", startMs: 0, speech: sample }] : []);
      await finish(recording.id, "emailed");
      assert.deepEqual(deliveries(), [member + "/1", lead + "/1"]);
      for (const { raw } of inbox.messages.splice(0)) {
        const { video, transcript, text } = decodeRecordingMail(raw);
        assert(video.equals(webm("video 1")));
        assert.equal(transcript, sample ? "[00:00] Test Analyst: " + sample : "[No speech detected in this part.]");
        assert.match(text, expectedBody);
        assert(!text.includes("private provider details"));
      }
    }
    console.log("Recording part order, selective email retry, summary outage and silent audio passed.");
  } finally { await inbox.close(); }
}
