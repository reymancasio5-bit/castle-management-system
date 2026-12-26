import { randomUUID } from "node:crypto";
import { open, unlink, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CastleError } from "../domain";

const unavailable = () => new CastleError(
  "Castle couldn’t access temporary recording storage. Try again.", "RECORDING_STORAGE", 503,
);

async function anonymousFile() {
  const path = join(tmpdir(), "castle-" + randomUUID());
  const file = await open(path, "wx+", 0o600);
  try {
    // Remove the name before writing any media. The OS reclaims the data
    // when the handle closes, including if the server process exits.
    await unlink(path);
    return file;
  } catch {
    await file.close();
    throw unavailable();
  }
}

async function readVideo(file: FileHandle, position: number, size: number, type: string) {
  try {
    const bytes = new Uint8Array(size);
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await file.read(bytes, offset, size - offset, position + offset);
      if (!bytesRead) throw unavailable();
      offset += bytesRead;
    }
    return new Blob([bytes], { type });
  } catch {
    throw unavailable();
  }
}

// One file per recording. Readers retain only their range, never the uploaded Blob.
export class RecordingStore {
  private file?: Promise<FileHandle>;
  private end = 0;
  private closed = false;

  async save(video: Blob): Promise<() => Promise<Blob>> {
    if (this.closed || !video.size) throw unavailable();
    try {
      const file = await (this.file ??= anonymousFile().catch(() => {
        this.file = undefined;
        throw unavailable();
      }));
      const { size, type } = video;
      const bytes = new Uint8Array(await video.arrayBuffer());
      // A recorder handoff can overlap the previous recorder's last upload.
      // Reserve a disjoint range before waiting for any write to complete.
      const position = this.end;
      this.end += size;
      for (let offset = 0; offset < size;) {
        const { bytesWritten } = await file.write(bytes, offset, size - offset, position + offset);
        if (!bytesWritten) throw unavailable();
        offset += bytesWritten;
      }
      return () => readVideo(file, position, size, type);
    } catch {
      throw unavailable();
    }
  }

  async close() {
    this.closed = true;
    await (await this.file)?.close();
  }
}
