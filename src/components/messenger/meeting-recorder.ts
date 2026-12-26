import { recordingBytes } from "@/lib/meeting-recording";
import type { CallView } from "./calls-session";
import { voiceRate, VoiceTurns, type Voice } from "./recording-voices";

export type RecordingPart = { video: Blob; part: number; voices: Voice[] };

// A timeslice is a fragment, not a playable file. Rotate the video encoder
// before the combined video and isolated speech reach the upload limit.
const rotateBytes = 8 * 1024 * 1024;
const rotateMs = 180_000;
const fps = 12;
const formats = ["video/webm;codecs=vp8,opus", "video/mp4"];

function supportedFormat() {
  if (typeof window === "undefined" || !window.AudioContext || !window.AudioWorkletNode || !window.MediaRecorder?.isTypeSupported ||
    !HTMLCanvasElement.prototype.captureStream) return;
  return formats.find(format => MediaRecorder.isTypeSupported(format));
}

export function canRecordMeeting() {
  return !!supportedFormat();
}

type Tile = { name: string; track?: MediaStreamTrack };
const camera = (media?: MediaStream) => media?.getVideoTracks()[0];

// Detached video elements keep the recording independent of how the call
// window is displayed. Their streams reference existing tracks, never clones.
class Stage {
  private canvas = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D;
  private players = new Map<MediaStreamTrack, HTMLVideoElement>();
  private started = performance.now();

  constructor() {
    this.canvas.width = 960;
    this.canvas.height = 540;
    this.ctx = this.canvas.getContext("2d", { alpha: false })!;
  }

  capture() {
    return this.canvas.captureStream(fps);
  }

  private player(track: MediaStreamTrack) {
    const existing = this.players.get(track);
    if (existing) return existing;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([track]);
    this.players.set(track, video);
    void video.play().catch(() => {
      // Removing a tile while playback is starting can abort play().
    });
    return video;
  }

  private release(track: MediaStreamTrack, video: HTMLVideoElement) {
    video.pause();
    video.srcObject = null;
    this.players.delete(track);
  }

  close() {
    this.players.forEach((video, track) => this.release(track, video));
    this.canvas.width = 0;
  }

  private grid(tiles: Tile[], left: number, width: number, presentation = false) {
    const ctx = this.ctx;
    const height = 476;
    const cols = tiles.length === 2 && width > height ? 2 :
      Math.max(1, Math.round(Math.sqrt(tiles.length * width / height * 9 / 16)));
    const rows = Math.ceil(tiles.length / cols);
    const w = Math.floor((width + 6) / cols) - 6;
    const h = Math.floor((height + 6) / rows) - 6;
    tiles.forEach(({ name, track }, index) => {
      const row = Math.floor(index / cols);
      const count = Math.min(cols, tiles.length - row * cols);
      ctx.save();
      ctx.translate(left + (index % cols + (cols - count) / 2) * (w + 6), 52 + row * (h + 6));
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, 9);
      ctx.clip();
      ctx.fillStyle = presentation ? "#030b17" : "#172c49";
      ctx.fillRect(0, 0, w, h);
      const video = track?.readyState === "live" && track.enabled ? this.player(track) : undefined;
      if (video && !track?.muted && video.readyState >= 2 && video.videoWidth && video.videoHeight) {
        const ratio = Math.min(w / video.videoWidth, h / video.videoHeight);
        const vw = video.videoWidth * ratio, vh = video.videoHeight * ratio;
        ctx.drawImage(video, (w - vw) / 2, (h - vh) / 2, vw, vh);
      } else if (h > 55) {
        const radius = Math.min(35, w / 4, (h - 33) / 3);
        ctx.fillStyle = "#baddff";
        ctx.beginPath();
        ctx.arc(w / 2, (h - 20) / 2, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#153458";
        ctx.font = "bold " + Math.max(11, radius * 0.8) + "px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(Array.from(name)[0]?.toUpperCase() ?? "", w / 2, (h - 20) / 2, radius * 1.5);
      }
      ctx.textAlign = "left";
      ctx.font = (w < 110 ? "11" : "14") + "px sans-serif";
      const label = presentation ? name + " · Shared screen" : name;
      ctx.fillStyle = "#061326db";
      ctx.fillRect(0, h - 24, Math.min(w, ctx.measureText(label).width + 18), 24);
      ctx.fillStyle = "white";
      ctx.fillText(label, 8, h - 12, w - 16);
      ctx.restore();
    });
  }

  draw(view: CallView, roster: Set<string>) {
    const ctx = this.ctx;
    ctx.fillStyle = "#09182c";
    ctx.fillRect(0, 0, 960, 540);
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#72dfcc";
    ctx.font = "bold 21px sans-serif";
    ctx.fillText("Castle", 16, 26);
    ctx.fillStyle = "#eff6ff";
    ctx.font = "16px sans-serif";
    ctx.fillText(view.groupName || "Call", 104, 26, 648);
    ctx.fillStyle = "#ff687e";
    ctx.beginPath();
    ctx.arc(795, 26, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#eff6ff";
    const elapsed = Math.floor((performance.now() - this.started) / 1000);
    ctx.fillText("Recording  " + Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0"), 810, 26, 134);

    const people: Tile[] = [{ name: "Recorder", track: view.camera ? camera(view.local) : undefined }];
    const screens: Tile[] = [];
    if (view.display) screens.push({ name: "Recorder", track: camera(view.display) });
    for (const participant of view.participants) {
      if (!roster.has(participant.id) || participant.state !== "connected") continue;
      const name = participant.peer.name;
      people.push({ name, track: participant.camera ? camera(participant.media) : undefined });
      if (participant.screen) screens.push({ name, track: camera(participant.screen) });
    }
    const used = new Set([...people, ...screens].map(tile => tile.track));
    this.players.forEach((video, track) => {
      if (!used.has(track)) this.release(track, video);
    });
    if (screens.length) {
      const side = people.length > 8 ? 246 : 176;
      this.grid(screens, 12, 930 - side, true);
      this.grid(people, 948 - side, side);
    } else this.grid(people, 12, 936);
  }
}

function encoder(stream: MediaStream, mimeType: string, bytes: (size: number) => void, fail: () => void) {
  const recorder = new MediaRecorder(stream, {
    mimeType, audioBitsPerSecond: 40_000, ...(stream.getVideoTracks().length ? { videoBitsPerSecond: 350_000 } : {}),
  });
  const chunks: Blob[] = [];
  const result = new Promise<Blob>(resolve => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType.split(";")[0] }));
  });
  recorder.ondataavailable = event => {
    if (!event.data.size) return;
    chunks.push(event.data);
    bytes(event.data.size);
  };
  recorder.onerror = fail;
  return { recorder, result };
}

export class MeetingRecorder {
  private stage?: Stage;
  private roster = new Set<string>();
  private context?: AudioContext;
  private tap?: AudioWorkletNode;
  private speakers: string[] = [];
  private composite?: MediaStream;
  private mix?: MediaStream;
  private timer?: number;
  private part = 0;
  private finishPart?: () => Promise<RecordingPart>;
  private output = Promise.resolve();
  private stopped = false;
  private failed = false;

  constructor(
    private view: () => CallView,
    private onPart: (part: RecordingPart) => void,
    private onFailure: (message: string) => void,
  ) {}

  async start() {
    if (this.stopped || this.context || !canRecordMeeting()) throw new Error("Recording is unavailable in this browser.");
    const initial = this.view();
    if (!initial.local?.getAudioTracks().some(t => t.readyState === "live") ||
        !initial.participants.some(p => p.state === "connected" && p.media)) {
      throw new Error("Wait for the call to connect before recording.");
    }
    this.roster = new Set(initial.participants.map(p => p.id));
    try {
      const context = this.context = new AudioContext({ sampleRate: voiceRate });
      await context.audioWorklet.addModule("/recording-voices.js");
      if (this.stopped) return;
      this.speakers = ["self", ...initial.participants.map(p => p.peer.id)];
      const tap = this.tap = new AudioWorkletNode(context, "castle-voices", {
        numberOfInputs: this.speakers.length, numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit",
      });
      tap.onprocessorerror = () => this.fail("The browser stopped capturing microphone audio.");
      const destination = context.createMediaStreamDestination();
      this.mix = destination.stream;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -8;
      limiter.knee.value = 6;
      limiter.connect(destination);
      const connect = (stream: MediaStream, input: number) => {
        const source = context.createMediaStreamSource(stream);
        source.connect(limiter);
        source.connect(tap, 0, input);
      };
      connect(initial.local, 0);
      // Continue capturing the connected speakers while a late joiner's
      // connection is negotiated. Never mix a voice from a different segment.
      const mixed = new Set<string>();
      const addVoices = (view: CallView) => {
        for (const p of view.participants) {
          if (!this.roster.has(p.id) || mixed.has(p.id) || p.state !== "connected" ||
              !p.media?.getAudioTracks().some(track => track.readyState === "live")) continue;
          connect(p.media, this.speakers.indexOf(p.peer.id));
          mixed.add(p.id);
        }
      };
      addVoices(initial);
      // AudioContext.resume can remain pending if the browser requires a gesture.
      if (context.state !== "running") {
        let timeout: number | undefined;
        try {
          await Promise.race([context.resume(), new Promise<void>((_, reject) => {
            timeout = window.setTimeout(reject, 5000);
          })]);
        } finally { window.clearTimeout(timeout); }
      }
      if (this.stopped) return;
      const stage = this.stage = new Stage();
      this.composite = stage.capture();
      this.composite.addTrack(this.mix.getAudioTracks()[0]);
      this.beginPart();
      stage.draw(this.view(), this.roster);
      // Keep drawing when the call is minimized or the tab is in the background.
      this.timer = window.setInterval(() => {
        try {
          const view = this.view();
          if (mixed.size < this.roster.size) addVoices(view);
          stage.draw(view, this.roster);
        }
        catch { this.fail("The meeting video could not be captured."); }
      }, 1000 / fps);
    } catch {
      if (this.stopped) return;
      this.failed = true;
      await this.stop();
      throw new Error("Couldn’t start the recorder. Check browser audio permissions and try again.");
    }
  }

  private beginPart() {
    const format = supportedFormat()!;
    const part = ++this.part;
    const start = performance.now();
    let videoBytes = 0;
    const voices = new VoiceTurns(this.speakers);
    const fail = () => this.fail("The browser stopped capturing this recording.");
    const bytes = (count: number) => {
      if (this.stopped || part !== this.part) return;
      videoBytes += count;
      if (videoBytes + voices.bytes >= rotateBytes || voices.full || performance.now() - start >= rotateMs) {
        this.flush();
        try { this.beginPart(); } catch { fail(); }
      }
    };
    const video = encoder(this.composite!, format, bytes, fail);
    this.tap!.port.onmessage = ({ data }) => {
      if (this.stopped) return;
      voices.add(data.frame, data.inputs);
      bytes(0);
    };
    video.recorder.start(1000);
    this.finishPart = async () => {
      if (video.recorder.state !== "inactive") video.recorder.stop();
      return { video: await video.result, voices: voices.finish(), part };
    };
  }

  private flush() {
    if (!this.finishPart) return;
    const current = this.finishPart();
    this.finishPart = undefined;
    this.output = this.output.then(async () => {
      const pair = await current;
      if (this.failed) return;
      if (!pair.video.size) return this.fail("The recording was too short to send.");
      const size = pair.voices.reduce((n, voice) => n + voice.audio.size, pair.video.size);
      if (size > recordingBytes) return this.fail("The recording exceeded the email attachment limit.");
      this.onPart(pair);
    }).catch(() => this.fail("Couldn’t prepare the recording for email."));
  }

  private fail(message: string) {
    if (this.failed) return;
    this.failed = true;
    void this.stop();
    this.onFailure(message);
  }

  async stop() {
    if (!this.stopped) {
      this.stopped = true;
      window.clearInterval(this.timer);
      this.flush();
      // Only the canvas and audio destination tracks belong to the recorder.
      this.composite?.getVideoTracks().forEach(track => track.stop());
      this.mix?.getAudioTracks().forEach(track => track.stop());
      this.tap?.port.close();
      this.tap = undefined;
      this.stage?.close();
      if (this.context) void this.context.close().catch(() => {});
      this.context = undefined;
      this.stage = undefined;
      this.composite = undefined;
      this.mix = undefined;
    }
    await this.output;
  }
}
