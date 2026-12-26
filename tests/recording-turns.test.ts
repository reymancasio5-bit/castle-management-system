import assert from "node:assert/strict";
import test from "node:test";
import { VoiceTurns, voiceRate } from "../src/components/messenger/recording-voices";

const quantum = 128;
const loud = new Float32Array(quantum).fill(0.2);
const quiet = new Float32Array(quantum).fill(0.001);

test("isolated microphones preserve speech order, overlap and pauses on the same clock", async () => {
  const turns = new VoiceTurns(["self", "remote", "quiet", "absent"]);
  for (let i = 0; i < 220; i++) {
    turns.add(80_000 + i * quantum, [
      (i >= 25 && i < 75) || i >= 175 ? loud : quiet,
      i >= 50 && i < 65 ? loud : quiet,
      quiet, undefined,
    ]);
  }
  const clips = turns.finish();
  assert.deepEqual(clips.map(({ speaker, startMs }) => [speaker, startMs]), [
    ["self", 200], ["remote", 400], ["self", 1400],
  ]);
  assert.equal(clips.reduce((n, clip) => n + clip.audio.size, 0), turns.bytes);
  const wav = Buffer.from(await clips[0].audio.arrayBuffer());
  assert.equal(clips[0].audio.type, "audio/wav");
  assert.equal(wav.readUInt32LE(24), voiceRate);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  assert.equal(wav.readInt16LE(44), 33, "Quiet audio just before speech should be preserved");
  assert.equal(wav.readInt16LE(44 + 20 * quantum * 2), 6554);
});

test("silent microphones and short clicks produce no speech clips", () => {
  const turns = new VoiceTurns(["self", "remote"]);
  for (let i = 0; i < 150; i++) turns.add(i * quantum, [i === 20 ? loud : quiet, undefined]);
  assert.deepEqual(turns.finish(), []);
});

test("continuous speech splits into bounded clips and rotation reserves room for simultaneous starts", () => {
  const turns = new VoiceTurns(["self"]);
  for (let i = 0; i < 4000; i++) turns.add(i * quantum, [loud]);
  assert.deepEqual(turns.finish().map(clip => clip.startMs), [0, 30_000]);
  const several = new VoiceTurns(["self", "remote"]);
  let frame = 0;
  for (let i = 0; i < 50; i++) {
    assert.equal(several.full, false);
    for (let n = 0; n < 8; n++) several.add(frame++ * quantum, [loud, loud]);
    several.add(frame++ * quantum, [undefined, undefined]);
  }
  assert.equal(several.full, true);
  assert.equal(several.finish().length, 100);
});
