import "server-only";
import { CastleError } from "../domain";
import type { RecordingStatus } from "../meeting-recording";
import { messagingEmployeeSql } from "./auth";
import { transaction } from "./database";
import { emailRecording, summarizeRecording, type RecordingSummary } from "./recording-delivery";
import { RecordingStore } from "./recording-store";

type Part = {
  video: () => Promise<Blob>;
  transcript: string;
  // Undefined until the first attempt. An empty list means everyone got this part.
  retry?: string[];
};

export type RecordingTrack = {
  parts: Part[];
  expected?: boolean;
  busy?: boolean;
  finished?: boolean;
};

// One batch per press of Record. Each change of recorder or roster opens a
// track in capture order, even when an earlier upload finishes out of order.
export class RecordingBatch {
  private readonly started = Date.now();
  private readonly attendees = new Map<string, string>();
  private readonly tracks: RecordingTrack[] = [];
  private readonly store = new RecordingStore();
  private bytes = 0;
  private summary?: RecordingSummary;
  private ended?: number;
  private lastUpload = 0;
  private expires?: number;
  private sending = false;
  private delivered = false;
  private status: RecordingStatus = "pending";

  addTrack(people: { id: string; email: string }[]) {
    for (const { id, email } of people) {
      if (!this.attendees.has(id)) this.attendees.set(id, email);
    }
    const track: RecordingTrack = { parts: [] };
    this.tracks.push(track);
    return track;
  }

  get accepting() {
    return this.status === "pending" && !this.sending &&
      (!this.ended || Date.now() - this.ended < 15 * 60_000);
  }

  uploadSettled(track: RecordingTrack) {
    track.busy = false;
    this.lastUpload = Date.now();
  }

  async save(track: RecordingTrack, video: Blob, transcript: string) {
    const size = video.size + Buffer.byteLength(transcript);
    if (this.bytes + size > 2 * 1024 ** 3) {
      throw new CastleError("This recording reached its storage limit. Start a new recording.", "RECORDING_LIMIT", 413);
    }
    this.bytes += size;
    try {
      track.parts.push({ video: await this.store.save(video), transcript });
    } catch (error) {
      this.bytes -= size;
      throw error;
    }
  }

  stop() {
    this.ended ??= Date.now();
    this.progress();
  }

  // The client polls with finish. If a tab disappears after uploading, the
  // server timer still delivers available media after a bounded grace period.
  progress(retry = false): RecordingStatus {
    if (!this.ended) return "staged";
    if (this.sending || (this.status !== "pending" && !(retry && this.status === "failed"))) return this.status;
    if (this.tracks.some(track => track.busy)) return "pending";
    const missing = this.tracks.some(track => track.expected && !track.finished);
    // A long upload or a retriable transcription failure must leave the next
    // part time to arrive. A missing tab cannot hold the batch indefinitely.
    if (missing && this.accepting && Date.now() - Math.max(this.ended, this.lastUpload) < 120_000) return "pending";
    this.sending = true;
    this.status = "pending";
    void this.send(missing).then(status => {
      this.status = status;
    }).catch(() => {
      // Never expose SMTP diagnostics, transcript content or provider errors.
      this.status = "failed";
    }).finally(() => {
      this.sending = false;
      this.expires = Date.now() + 15 * 60_000;
      if (this.status !== "failed") this.release();
    });
    return this.status;
  }

  expired() {
    if (this.sending || !this.expires || Date.now() < this.expires) return false;
    if (this.status === "failed") this.release();
    return true;
  }

  private release() {
    this.summary = undefined;
    for (const track of this.tracks) track.parts.length = 0;
    this.attendees.clear();
    void this.store.close().catch(() => console.error("Castle could not release a temporary recording file."));
  }

  private async send(missing: boolean): Promise<RecordingStatus> {
    const parts = this.tracks.flatMap(track => track.parts);
    if (!parts.length) return "empty";
    const transcripts = parts.map(part => part.transcript);
    this.summary ??= await summarizeRecording(transcripts, missing);
    // Usually the entire transcript fits comfortably alongside each video.
    // Keep separate transcripts for exceptionally long meetings.
    const combined = parts.length > 1 && transcripts.reduce((n, text) => n + Buffer.byteLength(text), 0) <= 2 * 1024 ** 2
      ? transcripts.map((text, i) => `Part ${i + 1} of ${parts.length}\n${text}`).join("\n\n") : undefined;
    for (const [index, part] of parts.entries()) {
      if (part.retry?.length === 0) continue;
      // Recheck access and the captured address before each group of private
      // messages. A changed account cannot inherit another person's recording.
      const eligible = await transaction(async db => (await db.query<{id: string; email: string}>(`
        SELECT e.id, e.email FROM employees e JOIN accounts a ON a.employee_id = e.id
        WHERE e.id = ANY($1) AND ${messagingEmployeeSql}`, [[...this.attendees.keys()]])).rows);
      const recipients = eligible.filter(({ id, email }) => this.attendees.get(id) === email &&
        (!part.retry || part.retry.includes(email))).map(person => person.email);
      if (!recipients.length) {
        part.retry = [];
        continue;
      }
      const result = await emailRecording({
        recipients, video: await part.video(), transcript: combined ?? part.transcript, combined: !!combined, summary: this.summary,
        part: index + 1, total: parts.length, startedAt: this.started, missingMedia: missing,
      });
      part.retry = result.failed;
      if (result.failed.length < recipients.length) this.delivered = true;
    }
    if (parts.some(part => part.retry?.length)) return "failed";
    if (!this.delivered) return "unavailable";
    return missing ? "partial" : "emailed";
  }
}
