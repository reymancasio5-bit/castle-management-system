import assert from "node:assert/strict";
import { mkdtemp, readdir, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { RecordingStore } from "../src/lib/server/recording-store";

test("concurrent recording parts remain anonymous, separately readable and reusable on retry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "castle-test-"));
  const variable = process.platform === "win32" ? "TEMP" : "TMPDIR";
  const original = process.env[variable];
  process.env[variable] = dir;
  const store = new RecordingStore();
  try {
    const parts = Array.from({ length: 8 }, (_, i) =>
      new Blob([new Uint8Array(100_003 + i).fill(i + 1)], { type: i % 2 ? "video/mp4" : "video/webm" }));
    const reads = await Promise.all(parts.map(part => store.save(part)));
    assert.deepEqual(await readdir(dir), []);
    await Promise.all([7, 0, 5, 3, 1, 2, 4, 6, 0, 7].map(async i => {
      const video = await reads[i]();
      assert.equal(video.type, parts[i].type);
      assert.deepEqual(await video.arrayBuffer(), await parts[i].arrayBuffer());
    }));
    await store.close();
    await assert.rejects(reads[0], { code: "RECORDING_STORAGE" });
    await assert.rejects(store.save(parts[0]), { code: "RECORDING_STORAGE" });
  } finally {
    if (original === undefined) delete process.env[variable];
    else process.env[variable] = original;
    await store.close();
    await rmdir(dir);
  }
});

test("closing one recording leaves another recording intact", async () => {
  const first = new RecordingStore();
  const second = new RecordingStore();
  try {
    const [a, b] = await Promise.all([first.save(new Blob(["a"])), second.save(new Blob(["b"]))]);
    await first.close();
    await assert.rejects(a, { code: "RECORDING_STORAGE" });
    assert.equal(await (await b()).text(), "b");
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});
