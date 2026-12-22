"use client";

import type { CallInfo, CallRequest, CallSetup, CallSync } from "@/lib/calls";

export type CallView = {
  call?: CallInfo;
  video: boolean;
  status: "Allow microphone access" | "Allow camera and microphone access" | "Calling" | "Ringing" |
    "Connecting" | "Connected" | "Reconnecting";
  started?: number;
  local?: MediaStream;
  remote?: MediaStream;
  camera: boolean;
  remoteCamera: boolean;
  muted: boolean;
};

class CallError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

async function signal<T>(input: CallRequest): Promise<T> {
  const response = await fetch("/api/messenger/calls", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Castle-Request": "workspace" },
    credentials: "same-origin", redirect: "error", cache: "no-store", body: JSON.stringify(input),
    signal: AbortSignal.timeout(10_000), keepalive: input.type === "end" || input.type === "decline",
  }).catch(() => { throw new CallError("Could not reach Castle. Check your connection and try again."); });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new CallError(body?.error?.message || "Castle could not confirm the call.", response.status);
  }
  return body;
}

export function declineCall(id: string) {
  return signal({ type: "decline", id });
}

function mediaError(error: unknown, video: boolean) {
  if (error instanceof CallError) return error.message;
  const device = video ? "camera and microphone" : "microphone";
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "Allow " + device + " access in your browser’s site settings and try again.";
    if (error.name === "NotFoundError") return "Check that your " + device + " can be detected and try again.";
    if (error.name === "NotReadableError") return "Close other apps using your " + device + " and try again.";
  }
  return "Could not set up the call. Check your devices and network and try again.";
}

const stopMedia = (stream?: MediaStream) => stream?.getTracks().forEach(track => track.stop());

// A session owns the devices, connection and a single outstanding exchange.
// Releasing it also cancels any delayed result from a browser permission prompt.
export class CallSession {
  private pc?: RTCPeerConnection;
  private tab = "";
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private deadline?: ReturnType<typeof setTimeout>;
  private candidates: (RTCIceCandidateInit & { candidate: string })[] = [];
  private sent = 0;
  private received = 0;
  private description?: string;
  private lastResponse = Date.now();
  private view: CallView;

  constructor(
    private conversationId: string,
    video: boolean,
    private incoming: CallInfo | undefined,
    private render: (view: CallView) => void,
    private finish: (message?: string) => void,
  ) {
    this.view = {
      video, camera: video, muted: false, remoteCamera: false,
      status: video ? "Allow camera and microphone access" : "Allow microphone access",
    };
  }

  private update(patch: Partial<CallView>) {
    if (this.closed) return;
    this.view = { ...this.view, ...patch };
    this.render(this.view);
  }

  private limit(ms: number, message: string) {
    clearTimeout(this.deadline);
    this.deadline = setTimeout(() => this.end(message), ms);
  }

  async connect() {
    const video = this.view.video;
    try {
      this.update({});
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
        throw new CallError("Use a browser with calling support over HTTPS or localhost.");
      }
      this.tab = crypto.randomUUID();
      this.limit(45_000, "Device permission timed out. Try calling again.");
      const local = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: video && { facingMode: "user", width: {ideal: 960}, height: {ideal: 540} },
      });
      if (this.closed) return stopMedia(local);
      this.update({ local, status: this.incoming ? "Connecting" : "Calling" });
      this.limit(20_000, "The call could not be started. Try again.");
      const setup = await signal<CallSetup>(this.incoming
        ? { type: "accept", id: this.incoming.id, tab: this.tab }
        : { type: "start", conversationId: this.conversationId, video, tab: this.tab });
      if (this.closed) return this.hangUp(setup.call.id);
      this.update({ call: setup.call, status: this.incoming ? "Connecting" : "Ringing" });
      this.limit(this.incoming ? 30_000 : 50_000, this.incoming ? "The call could not connect." : "No answer.");
      const pc = this.pc = new RTCPeerConnection({ iceServers: setup.iceServers });
      const remote = new MediaStream();
      pc.ontrack = ({ track }) => {
        remote.addTrack(track);
        this.update({ remote });
      };
      pc.onicecandidate = ({ candidate }) => {
        if (candidate && this.candidates.length < 96) {
          const { sdpMid, sdpMLineIndex, usernameFragment } = candidate;
          this.candidates.push({ candidate: candidate.candidate, sdpMid, sdpMLineIndex, usernameFragment });
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          clearTimeout(this.deadline);
          this.update({ status: "Connected", started: this.view.started ?? Date.now() });
        } else if (pc.connectionState === "failed") {
          this.end("Could not connect the call. Try another network or ask an administrator to check the call server.");
        } else if (pc.connectionState === "disconnected") {
          this.update({ status: "Reconnecting" });
          this.limit(18_000, "The call disconnected. Check your network and try again.");
        }
      };
      for (const track of local.getTracks()) {
        pc.addTrack(track, local);
        track.onended = () => this.end("A call device disconnected. Check your camera or microphone and try again.");
      }
      if (setup.offer) await pc.setRemoteDescription({ type: "offer", sdp: setup.offer });
      await pc.setLocalDescription(setup.offer ? await pc.createAnswer() : await pc.createOffer());
      this.description = pc.localDescription!.sdp;
      this.lastResponse = Date.now();
      await this.exchange();
    } catch (error) {
      this.end(mediaError(error, video));
    }
  }

  private async exchange() {
    const { call, camera } = this.view;
    const pc = this.pc;
    if (!call || !pc || this.closed) return;
    const count = this.candidates.length;
    try {
      const response = await signal<CallSync>({
        type: "sync", id: call.id, tab: this.tab, camera, received: this.received,
        needDescription: !pc.remoteDescription, description: this.description,
        candidates: count > this.sent ? this.candidates : undefined,
      });
      if (this.closed) return;
      this.lastResponse = Date.now();
      this.sent = count;
      this.description = undefined;
      if (response.state === "declined") return this.end("Call declined.", false);
      if (response.state === "ended") return this.end("Call ended.", false);
      if (response.state === "active" && this.view.status === "Ringing") {
        this.update({ status: "Connecting" });
        this.limit(30_000, "The call could not connect. Check your network and try again.");
      }
      if (response.description) await pc.setRemoteDescription({ type: "answer", sdp: response.description });
      if (pc.remoteDescription) {
        for (const candidate of response.candidates) {
          await pc.addIceCandidate(candidate);
          this.received++;
        }
      }
      if (response.camera !== this.view.remoteCamera) this.update({ remoteCamera: response.camera });
    } catch (error) {
      if (this.closed) return;
      if (error instanceof CallError && error.status === 404) {
        return this.end(this.view.status === "Ringing" ? "No answer." : "This call has expired.", false);
      }
      if (!(error instanceof CallError) || (error.status > 0 && error.status < 500) ||
          Date.now() - this.lastResponse > 16_000) {
        return this.end(mediaError(error, this.view.video));
      }
    }
    if (!this.closed) this.timer = setTimeout(() => void this.exchange(), this.view.started ? 2500 : 900);
  }

  toggleMute() {
    for (const track of this.view.local?.getAudioTracks() ?? []) track.enabled = this.view.muted;
    this.update({ muted: !this.view.muted });
  }

  toggleCamera() {
    for (const track of this.view.local?.getVideoTracks() ?? []) track.enabled = !this.view.camera;
    this.update({ camera: !this.view.camera });
  }

  private hangUp(id: string) {
    void signal({ type: "end", id, tab: this.tab }).catch(() => {});
  }

  end(message?: string, tellPeer = true) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.deadline);
    this.pc?.close();
    stopMedia(this.view.local);
    stopMedia(this.view.remote);
    if (tellPeer) {
      if (this.view.call) this.hangUp(this.view.call.id);
      else if (this.incoming) void declineCall(this.incoming.id).catch(() => {});
    }
    this.finish(message);
  }
}
