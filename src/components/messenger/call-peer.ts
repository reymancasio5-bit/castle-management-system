import type { CallInfo, CallRequest, CallSync } from "@/lib/calls";

type Outgoing = Extract<CallRequest, { type: "syncMeeting" }>["peers"][number];
type Incoming = Pick<CallSync, "description" | "candidates" | "camera" | "sharing">;
export type Participant = {
  id: string;
  peer: CallInfo["peer"];
  media?: MediaStream;
  screen?: MediaStream;
  camera: boolean;
  state: RTCPeerConnectionState;
};

// One instance per remote participant. Both ends agree on a single offerer
// and reserve a separate video track for presentations, even in voice calls.
export class CallPeer {
  private pc: RTCPeerConnection;
  private cameraSender?: RTCRtpSender;
  private screenSender?: RTCRtpSender;
  private departure?: RTCDataChannel;
  private candidates: NonNullable<Outgoing["candidates"]> = [];
  private sent = 0;
  private received = 0;
  private description?: string;
  private camera = false;
  private sharing = false;
  private media?: MediaStream;
  private screen?: MediaStream;
  private failed = false;

  constructor(
    readonly id: string,
    readonly peer: CallInfo["peer"],
    private offerer: boolean,
    private local: MediaStream,
    private video: boolean,
    private display: () => MediaStreamTrack | undefined,
    iceServers: RTCIceServer[],
    changed: () => void,
    leaving?: () => void,
  ) {
    const pc = this.pc = new RTCPeerConnection({ iceServers });
    // Let the recording tab cut the current part before the next server poll.
    // Only the authenticated meeting roster can authorize the next part.
    if (leaving && pc.createDataChannel) {
      const channel = this.departure = pc.createDataChannel("castle-departure", { negotiated: true, id: 0 });
      channel.onmessage = event => { if (event.data === "leave") leaving(); };
    }
    pc.onconnectionstatechange = changed;
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && this.candidates.length < 96) {
        const { sdpMid, sdpMLineIndex, usernameFragment } = candidate;
        this.candidates.push({ candidate: candidate.candidate, sdpMid, sdpMLineIndex, usernameFragment });
      }
    };
  }

  get participant(): Participant {
    return {
      id: this.id, peer: this.peer, camera: this.camera, media: this.media,
      screen: this.sharing ? this.screen : undefined,
      state: this.failed ? "failed" : this.pc.connectionState,
    };
  }

  outgoing(): Outgoing {
    return {
      participantId: this.id, received: this.received, needDescription: !this.pc.remoteDescription,
      description: this.description,
      candidates: this.candidates.length > this.sent ? this.candidates.slice() : undefined,
    };
  }

  // A poll can fail after reaching the server. Keep sending the same SDP and
  // cumulative candidates until the server acknowledges that exact snapshot.
  acknowledge(sent: Outgoing) {
    if (sent.candidates) this.sent = sent.candidates.length;
    if (sent.description) this.description = undefined;
  }

  async receive(input: Incoming) {
    if (this.failed) return;
    this.camera = input.camera;
    this.sharing = !!input.sharing;
    const pc = this.pc;
    if (this.offerer && !pc.localDescription) {
      for (const track of this.local.getAudioTracks()) pc.addTrack(track, this.local);
      // Reserve a camera slot even when the device is off. A late joiner
      // must still receive the presentation separately from the webcam.
      if (this.video) {
        this.cameraSender = pc.addTransceiver(this.local.getVideoTracks()[0] ?? "video",
          { direction: "sendrecv", streams: [this.local] }).sender;
      }
      this.screenSender = pc.addTransceiver("video", { direction: "sendrecv" }).sender;
      await this.updateDisplay();
      await pc.setLocalDescription(await pc.createOffer());
      this.description = pc.localDescription!.sdp;
    }
    if (input.description && !pc.remoteDescription) {
      await pc.setRemoteDescription({ type: this.offerer ? "answer" : "offer", sdp: input.description });
      // In SDP order the first video, when requested, is always the camera.
      const tracks = pc.getTransceivers();
      const microphone = tracks.find(t => t.receiver.track.kind === "audio")!;
      const videos = tracks.filter(t => t.receiver.track.kind === "video");
      const camera = this.video ? videos.shift() : undefined;
      const screen = videos[0];
      this.media = new MediaStream([microphone.receiver.track, ...(camera ? [camera.receiver.track] : [])]);
      if (screen) this.screen = new MediaStream([screen.receiver.track]);
      if (!this.offerer) {
        for (const track of this.local.getAudioTracks()) pc.addTrack(track, this.local);
        if (camera) {
          camera.direction = "sendrecv";
          this.cameraSender = camera.sender;
          await this.updateCamera();
        }
        if (screen) {
          screen.direction = "sendrecv";
          this.screenSender = screen.sender;
          await this.updateDisplay();
        }
        await pc.setLocalDescription(await pc.createAnswer());
        this.description = pc.localDescription!.sdp;
      }
    }
    if (pc.remoteDescription) {
      for (const candidate of input.candidates) {
        await pc.addIceCandidate(candidate);
        this.received++;
      }
    }
  }

  async updateCamera() {
    if (!this.failed && this.cameraSender) await this.cameraSender.replaceTrack(this.local.getVideoTracks()[0] ?? null);
  }

  async updateDisplay() {
    if (!this.failed && this.screenSender) await this.screenSender.replaceTrack(this.display() ?? null);
  }

  close(leaving = false) {
    if (this.departure) {
      this.departure.onmessage = null;
      if (leaving && this.departure.readyState === "open") {
        try { this.departure.send("leave"); } catch { /* The next poll also signals departure. */ }
      }
    }
    this.failed = true;
    this.pc.onconnectionstatechange = null;
    this.pc.onicecandidate = null;
    this.pc.close();
    this.media?.getTracks().forEach(track => track.stop());
    this.screen?.getTracks().forEach(track => track.stop());
    this.media = undefined;
    this.screen = undefined;
  }
}
