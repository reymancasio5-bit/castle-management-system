import type { RecordingCommand, RecordingNotice } from "@/lib/meeting-recording";
import type { CallView } from "./calls-session";
import { canRecordMeeting, MeetingRecorder, type RecordingPart } from "./meeting-recorder";

export type RecordingState = {
  notice?: RecordingNotice;
  starting?: boolean;
  message?: string;
  delivering?: boolean;
  retry?: () => void;
};

async function send(input: RecordingCommand | FormData): Promise<{ id?: string }> {
  const multipart = input instanceof FormData;
  const headers = new Headers({ "X-Castle-Request": "workspace" });
  if (!multipart) headers.set("Content-Type", "application/json");
  const response = await fetch("/api/messenger/recording", {
    method: "POST", headers, body: multipart ? input : JSON.stringify(input), cache: "no-store",
    credentials: "same-origin", redirect: "error", keepalive: !multipart && input.type === "stop",
    signal: AbortSignal.timeout(multipart ? 240_000 : 30_000),
  }).catch(() => { throw new Error("Couldn’t reach Castle. Check your connection."); });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error?.message || "Castle couldn’t process the recording.");
  return data;
}

// Keep only unacknowledged parts in the call tab. Each part has its own number,
// so a retry after a lost response doesn't send duplicate copies.
class Delivery {
  private queue: RecordingPart[] = [];
  private uploading = false;
  private complete = false;
  private failed = "";
  private sent = 0;

  constructor(private identity: { callId: string; tab: string; id: string },
    private show: (value: RecordingState) => void, private halt: () => void) {}

  add(part: RecordingPart) {
    this.queue.push(part);
    if (this.queue.length >= 3) this.halt();
    void this.flush();
  }

  finish() {
    this.complete = true;
    this.show({ delivering: true, message: "Transcribing and emailing… Keep this tab open." });
    void this.flush();
  }

  private async flush() {
    if (this.uploading) return;
    this.uploading = true;
    try {
      while (!this.failed && this.queue.length) {
        const { video, audio, part } = this.queue[0];
        const body = new FormData();
        for (const [field, value] of Object.entries(this.identity)) body.set(field, value);
        body.set("part", String(part));
        body.set("video", video, "meeting." + video.type.split("/")[1]);
        body.set("audio", audio, "speech." + audio.type.split("/")[1]);
        try {
          await send(body);
          this.queue.shift();
          this.sent++;
        } catch (error) {
          this.failed = (error as Error).message;
          this.halt();
        }
      }
      if (!this.complete) return;
      if (this.failed) {
        this.show({ message: this.failed + " Keep this tab open to retry.", retry: () => {
          if (!this.failed) return;
          this.failed = "";
          this.finish();
        } });
      } else {
        this.show({ message: this.sent ? "Recording emailed" : "No recording was captured." });
        void send({ type: "finish", ...this.identity }).catch(() => {});
      }
    } finally { this.uploading = false; }
  }
}

export class RecordingClient {
  private current?: RecordingNotice;
  private capture?: { recorder: MeetingRecorder; delivery: Delivery; id: string };
  private deliveries = new Map<string, RecordingState>();
  private closed = false;
  private starting = false;
  private message = "";
  private watchdog?: ReturnType<typeof setTimeout>;
  private ignored?: string;
  version = 0;

  constructor(private call: { callId: string; tab: string }, private view: () => CallView,
    private show: (state: RecordingState) => void) {}

  private render() {
    const pending = Array.from(this.deliveries.values());
    const failed = pending.find(state => state.retry);
    this.show({
      notice: this.current, starting: this.starting, delivering: pending.some(state => state.delivering),
      retry: failed?.retry, message: failed?.message ?? (pending.length && !this.current
        ? "Transcribing and emailing… Keep this tab open." : this.message),
    });
  }

  async start() {
    if (this.closed || this.starting || this.current) return;
    if (!canRecordMeeting()) return this.show({ message: "This browser can’t record meetings." });
    this.starting = true;
    this.message = "Checking email and transcription…";
    this.render();
    try {
      const notice = await send({ type: "request", ...this.call }) as RecordingNotice;
      if (this.closed) {
        void send({ type: "stop", id: notice.id, ...this.call }).catch(() => {});
        return;
      }
      this.starting = false;
      this.version++;
      this.sync(notice, this.version);
    } catch (error) {
      this.starting = false;
      this.message = (error as Error).message;
      this.render();
    }
  }

  // A poll launched before a click can return after the command. Ignore that
  // snapshot so a stale response cannot silently restart or cancel recording.
  sync(notice: RecordingNotice | null | undefined, version: number | undefined) {
    if (this.closed || this.starting || version !== this.version || (notice && notice.id === this.ignored)) return;
    if (this.current?.id !== notice?.id) {
      this.flush();
      this.message = notice ? "" : "Recording stopped.";
      this.current = notice ?? undefined;
      this.render();
    }
    clearTimeout(this.watchdog);
    if (!notice?.owner) return;
    this.watchdog = setTimeout(() => this.stop("Recording stopped because Castle lost contact."), 12_000);
    this.connected();
  }

  connected() {
    const notice = this.current;
    if (!notice?.owner || this.closed || this.capture || this.ignored === notice.id) return;
    const peers = this.view().participants;
    // Incoming audio is not available until WebRTC connects. A segment never
    // borrows a peer from the previous or following group of attendees.
    if (peers.length !== notice.participants.length - 1 || !peers.some(p => p.state === "connected" && p.media)
      || peers.some(p => !notice.participants.includes(p.peer.id))) return;

    const { id } = notice;
    const delivery = new Delivery({ ...this.call, id }, state => {
      if (state.retry || state.delivering) this.deliveries.set(id, state);
      else {
        this.deliveries.delete(id);
        if (!this.current) this.message = state.message ?? "";
      }
      this.render();
    }, () => { if (this.current?.id === id) this.stop(); });
    const recorder = new MeetingRecorder(this.view, part => delivery.add(part), message => {
      if (this.current?.id === id) this.stop(message);
    });
    this.capture = { recorder, delivery, id };
    void recorder.start().catch(error => {
      if (this.capture?.recorder === recorder) this.stop(error.message);
    });
  }

  private flush() {
    const capture = this.capture;
    if (!capture) return;
    this.capture = undefined;
    this.deliveries.set(capture.id, { delivering: true });
    void capture.recorder.stop().then(() => capture.delivery.finish());
  }

  departing(employeeId: string) {
    if (this.current?.owner && this.current.participants.includes(employeeId)) {
      this.ignored = this.current.id;
      this.flush();
      this.render();
    }
  }

  stop(message = "") {
    const id = this.current?.id;
    if (!id) return;
    if (!this.current?.owner) {
      // Other tabs can't stop the encoder directly. Keep the live indicator
      // and Stop button visible until the server confirms the change.
      this.message = "Requesting stop…";
      this.render();
      void send({ type: "stop", id, ...this.call }).catch(() => {
        if (this.current?.id !== id) return;
        this.message = "Couldn’t stop recording. Check your connection and try again.";
        this.render();
      });
      return;
    }
    this.version++;
    this.ignored = id;
    clearTimeout(this.watchdog);
    this.current = undefined;
    this.message = message || "Recording stopped.";
    this.flush();
    this.render();
    void send({ type: "stop", id, ...this.call }).catch(() => {
      this.message = "Couldn’t confirm the stop with Castle. Check your connection.";
      this.render();
    });
  }

  leave() {
    this.closed = true;
    clearTimeout(this.watchdog);
    this.current = undefined;
    this.flush();
    this.render();
  }
}
