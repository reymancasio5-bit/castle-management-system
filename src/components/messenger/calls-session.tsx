"use client";

import type { CallInfo, CallRequest, CallSetup, CallSync, MeetingSync } from "@/lib/calls";
import { CallPeer, type Participant } from "./call-peer";
import { callTone } from "./call-tone";
import { RecordingClient, type RecordingState } from "./recording-client";

export type CallView = {
  call?: CallInfo;
  video: boolean;
  groupName?: string;
  status: "Allow microphone access" | "Allow camera and microphone access" | "Calling" | "Ringing" |
    "Connecting" | "Connected" | "Reconnecting";
  started?: number;
  local?: MediaStream;
  display?: MediaStream;
  choosingScreen?: boolean;
  shareError?: string;
  participants: Participant[];
  camera: boolean;
  startingCamera?: boolean;
  cameraError?: string;
  muted: boolean;
};

class CallError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

async function signal<T>(input: CallRequest): Promise<T> {
  const response = await fetch("/api/messenger/calls", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Castle-Request": "workspace" },
    credentials: "same-origin", redirect: "error", cache: "no-store", body: JSON.stringify(input),
    signal: AbortSignal.timeout(10_000), keepalive: ["end", "decline", "leaveMeeting", "declineMeeting"].includes(input.type),
  }).catch(() => { throw new CallError("Could not reach Castle. Check your connection and try again."); });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new CallError(body?.error?.message || "Castle could not confirm the call.", response.status);
  }
  return body;
}

export function declineCall(call: CallInfo) {
  return signal({ type: call.groupName ? "declineMeeting" : "decline", id: call.id });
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
const cameraConstraints = { facingMode: "user", width: { ideal: 960 }, height: { ideal: 540 } };

// A session owns the devices and runs one signaling poll for all peers.
// Late results from either browser permission picker must release their tracks.
export class CallSession {
  recording?: RecordingClient;
  private peers = new Map<string, CallPeer>();
  private unavailable: Participant[] = [];
  private tab = "";
  private closed = false;
  private cameraRequest = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private deadline?: ReturnType<typeof setTimeout>;
  private ringback?: ReturnType<typeof callTone>;
  private lastResponse = Date.now();
  private view: CallView;

  constructor(
    private target: string | null | { name: string; memberIds: string[] },
    video: boolean,
    groupName: string | undefined,
    private incoming: CallInfo | undefined,
    private render: (view: CallView) => void,
    private finish: (message?: string) => void,
    private showRecording?: (state: RecordingState) => void,
  ) {
    this.view = {
      video, groupName, camera: video, muted: false, participants: [],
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

  private stopRinging() {
    this.ringback?.stop();
    this.ringback = undefined;
  }

  async connect() {
    const { video, groupName } = this.view;
    try {
      this.update({});
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
        throw new CallError("Use a browser with calling support over HTTPS or localhost.");
      }
      this.tab = crypto.randomUUID();
      if (!this.incoming) this.ringback = callTone(true);
      this.limit(45_000, "Device permission timed out. Try calling again.");
      const local = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: video && cameraConstraints,
      });
      if (this.closed) return stopMedia(local);
      for (const track of local.getAudioTracks()) {
        track.onended = () => this.end("Your microphone disconnected. Check your microphone and try again.");
      }
      for (const track of local.getVideoTracks()) this.watchCamera(track);
      this.update({ local, status: this.incoming ? "Connecting" : "Calling" });
      this.limit(20_000, "The call could not be started. Try again.");
      const setup = await signal<CallSetup>(this.incoming
        ? { type: groupName ? "joinMeeting" : "accept", id: this.incoming.id, tab: this.tab }
        : typeof this.target === "string"
          ? { type: groupName ? "startMeeting" : "start", conversationId: this.target, video, tab: this.tab }
          : { type: "startRoom", ...this.target!, video, tab: this.tab });
      if (this.closed) return this.hangUp(setup.call.id);
      if (this.showRecording) this.recording = new RecordingClient(
        { callId: setup.call.id, tab: this.tab }, () => this.view, this.showRecording);
      this.update({ call: setup.call, status: this.incoming ? "Connecting" : "Ringing" });
      this.ringback?.start();
      this.limit(this.incoming ? 30_000 : 50_000, this.incoming ? "The call could not connect." : "No answer.");
      if (!setup.participantId) {
        const peer = this.addPeer(setup, setup.call.peer.id, setup.call.peer, !this.incoming);
        await peer.receive({ description: setup.offer, camera: video, candidates: [] });
      }
      this.lastResponse = Date.now();
      await this.exchange(setup);
    } catch (error) {
      this.end(mediaError(error, video));
    }
  }

  private addPeer(setup: CallSetup, id: string, member: CallInfo["peer"], offerer: boolean) {
    const peer = new CallPeer(id, member, offerer, this.view.local!, this.view.video,
      () => this.view.display?.getVideoTracks()[0], setup.iceServers, () => this.refreshParticipants(),
      setup.participantId ? () => this.recording?.departing(member.id) : undefined);
    this.peers.set(id, peer);
    return peer;
  }

  private refreshParticipants() {
    if (this.closed) return;
    const participants = Array.from(this.peers.values(), peer => peer.participant).concat(this.unavailable);
    if (participants.some(p => p.state === "connected")) {
      clearTimeout(this.deadline);
      this.update({ participants, status: "Connected", started: this.view.started ?? Date.now() });
    } else if (!this.view.groupName && participants[0]?.state === "failed") {
      this.end("Could not connect the call. Try another network or ask an administrator to check the call server.");
    } else if (this.view.status === "Connected") {
      this.update({ participants, status: "Reconnecting" });
      this.limit(18_000, "The call disconnected. Check your network and try again.");
    } else {
      this.update({ participants });
    }
    this.recording?.connected();
  }

  private async exchange(setup: CallSetup) {
    if (this.closed) return;
    const { call, participantId } = setup;
    const common = { id: call.id, tab: this.tab, camera: this.view.camera, sharing: !!this.view.display };
    const peers = Array.from(this.peers.values(), peer => peer.outgoing());
    const recordingVersion = this.recording?.version;
    try {
      let response: MeetingSync | CallSync;
      if (participantId) {
        response = await signal<MeetingSync>({ type: "syncMeeting", ...common, peers });
      } else {
        const { received, needDescription, description, candidates } = peers[0];
        response = await signal<CallSync>({ type: "sync", ...common, received, needDescription, description, candidates });
      }
      if (this.closed) return;
      this.lastResponse = Date.now();
      if (response.state === "declined") return this.end("Call declined.", false);
      if (response.state === "ended" || response.state === "expired") {
        if (this.view.status === "Ringing") return this.end("No answer.", false);
        return this.end(participantId ? "Meeting ended." : "Call ended.", false);
      }
      if (response.state === "active" && this.view.status === "Ringing") {
        this.stopRinging();
        this.update({ status: "Connecting" });
        this.limit(30_000, "The call could not connect. Check your network and try again.");
      }
      this.recording?.sync(response.recording, recordingVersion);
      for (const sent of peers) this.peers.get(sent.participantId)?.acknowledge(sent);
      if ("peers" in response) {
        const live = new Set(response.peers.map(p => p.participantId));
        for (const [id, peer] of this.peers) {
          if (live.has(id)) continue;
          peer.close();
          this.peers.delete(id);
        }
        this.unavailable = [];
        await Promise.all(response.peers.map(async remote => {
          const id = remote.participantId;
          // A broken connection to one person must not interrupt the others.
          try {
            const peer = this.peers.get(id) ?? this.addPeer(setup, id, remote.peer, participantId! < id);
            await peer.receive(remote);
          } catch {
            const peer = this.peers.get(id);
            if (peer) peer.close();
            else this.unavailable.push({ id, peer: remote.peer, camera: false, state: "failed" });
          }
        }));
      } else {
        await this.peers.get(call.peer.id)!.receive(response);
      }
      this.refreshParticipants();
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
    const negotiating = !this.view.started || this.view.participants.some(p => p.state === "new" || p.state === "connecting");
    if (!this.closed) this.timer = setTimeout(() => void this.exchange(setup), negotiating ? 750 : 1800);
  }

  toggleMute() {
    for (const track of this.view.local?.getAudioTracks() ?? []) track.enabled = this.view.muted;
    this.update({ muted: !this.view.muted });
  }

  private watchCamera(track: MediaStreamTrack) {
    track.onended = () => {
      if (!this.closed && this.view.local?.getVideoTracks().includes(track)) {
        this.stopCamera("Your camera disconnected. You can turn it back on when it’s available.");
      }
    };
  }

  private stopCamera(cameraError?: string) {
    // Release capture synchronously, independently of signaling or peer failures.
    this.cameraRequest++;
    const local = this.view.local;
    for (const track of local?.getVideoTracks() ?? []) {
      track.onended = null;
      track.stop();
      local?.removeTrack(track);
    }
    this.update({ camera: false, startingCamera: false, cameraError });
    for (const peer of this.peers.values()) void peer.updateCamera().catch(() => {});
  }

  async toggleCamera() {
    const { video, local, camera, startingCamera } = this.view;
    if (this.closed || !video || !local) return;
    if (camera || startingCamera) return this.stopCamera();

    const request = ++this.cameraRequest;
    this.update({ startingCamera: true, cameraError: undefined });
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: cameraConstraints });
      // A browser permission prompt can outlive Cancel, Leave or a later request.
      if (this.closed || request !== this.cameraRequest) return stopMedia(stream);
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === "ended") throw new Error("Camera unavailable");
      this.watchCamera(track);
      local.addTrack(track);
      this.update({ camera: true, startingCamera: false });
      const recipients = Array.from(this.peers.values()).filter(peer => peer.participant.state !== "failed");
      const results = await Promise.allSettled(recipients.map(peer => peer.updateCamera()));
      if (this.closed || request !== this.cameraRequest) return;
      const remaining = results.filter((_, i) => this.peers.get(recipients[i].id) === recipients[i]);
      const failures = remaining.filter(result => result.status === "rejected");
      if (failures.length && failures.length === remaining.length) {
        this.stopCamera("Couldn’t send your video. Your camera is off. Try turning it on again.");
      } else if (failures.length) {
        this.update({ cameraError: "Some participants can’t see your video." });
      }
    } catch (error) {
      stopMedia(stream);
      if (this.closed || request !== this.cameraRequest) return;
      this.stopCamera(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Camera access was denied. Allow it in your browser’s site settings to turn video on."
        : "Couldn’t start the camera. Check your device and try again.");
    }
  }

  async toggleScreen() {
    if (this.view.display) return this.stopScreen();
    if (this.closed || this.view.choosingScreen || !this.view.started) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      return this.update({ shareError: "Screen sharing is unavailable in this browser. Try a desktop browser." });
    }
    this.update({ choosingScreen: true, shareError: undefined });
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
      if (this.closed) return stopMedia(display);
      const track = display.getVideoTracks()[0];
      if (!track || track.readyState === "ended") return stopMedia(display);
      track.onended = () => { if (display === this.view.display) this.stopScreen(); };
      this.update({ display });
      const recipients = Array.from(this.peers.values()).filter(peer => peer.participant.state !== "failed");
      const results = await Promise.allSettled(recipients.map(peer => peer.updateDisplay()));
      if (this.closed || this.view.display !== display) return;
      // Participants can leave while replaceTrack is pending. Keep sending
      // to everyone else if one browser cannot accept the display track.
      const remaining = results.filter((_, i) => this.peers.has(recipients[i].id));
      const failures = remaining.filter(result => result.status === "rejected");
      if (failures.length && failures.length === remaining.length) throw new Error("Screen unavailable");
      if (failures.length) this.update({ shareError: "Some participants can’t see your screen." });
    } catch (error) {
      this.stopScreen();
      if (!(error instanceof DOMException && error.name === "NotAllowedError")) {
        this.update({ shareError: "Couldn’t share this screen. Choose another window or check your screen recording permissions." });
      }
    } finally {
      this.update({ choosingScreen: false });
    }
  }

  private stopScreen() {
    if (!this.view.display) return;
    stopMedia(this.view.display);
    this.update({ display: undefined, shareError: undefined });
    for (const peer of this.peers.values()) void peer.updateDisplay().catch(() => {});
  }

  private hangUp(id: string) {
    void signal({ type: this.view.groupName ? "leaveMeeting" : "end", id, tab: this.tab }).catch(() => {});
  }

  end(message?: string, tellPeer = true) {
    if (this.closed) return;
    this.closed = true;
    this.recording?.leave();
    clearTimeout(this.timer);
    clearTimeout(this.deadline);
    this.stopRinging();
    for (const peer of this.peers.values()) peer.close(true);
    this.peers.clear();
    stopMedia(this.view.display);
    stopMedia(this.view.local);
    if (tellPeer) {
      if (this.view.call) this.hangUp(this.view.call.id);
      else if (this.incoming) void declineCall(this.incoming).catch(() => {});
    }
    this.finish(message);
  }
}
