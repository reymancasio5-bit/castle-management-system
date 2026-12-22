"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Mic, MicOff, Minimize2, Phone, PhoneOff, Video, VideoOff, Volume2, X } from "lucide-react";
import type { CallInfo } from "@/lib/calls";
import { CallSession, declineCall, type CallView } from "./calls-session";
import styles from "./calls.module.css";

type Props = { viewerId: string; incoming?: CallInfo | null; children: ReactNode };
type Controls = { startCall: (conversationId: string, video: boolean) => void; busy: boolean };
const Context = createContext<Controls>({ startCall: () => {}, busy: true });
export const useCalls = () => useContext(Context);

export function CallProvider(props: Props) {
  return <Calls key={props.viewerId} {...props}/>;
}

function Calls({ viewerId, incoming, children }: Props) {
  const session = useRef<CallSession | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const [view, setView] = useState<CallView>();
  const [ignored, setIgnored] = useState("");
  const [notice, setNotice] = useState("");
  const ring = incoming && incoming.id !== ignored && !view ? incoming : null;
  const busy = !!view || !!ring;
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const calls = new BroadcastChannel("castle-calls-" + viewerId);
    channel.current = calls;
    calls.onmessage = event => { if (typeof event.data === "string") setIgnored(event.data); };
    return () => { channel.current = null; calls.close(); };
  }, [viewerId]);
  const dismissRing = useCallback((id: string) => {
    setIgnored(id);
    channel.current?.postMessage(id);
  }, []);
  useEffect(() => {
    const exit = () => session.current?.end();
    window.addEventListener("pagehide", exit);
    return () => {
      window.removeEventListener("pagehide", exit);
      exit();
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 7500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!ring) return;
    const timer = setTimeout(() => setIgnored(ring.id), Math.max(0, Date.parse(ring.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [ring]);

  const begin = useCallback((conversationId: string, video: boolean, answering?: CallInfo) => {
    if (session.current) return;
    if (answering) dismissRing(answering.id);
    setNotice("");
    const active = new CallSession(conversationId, video, answering, setView, message => {
      session.current = null;
      setView(undefined);
      setNotice(message ?? "");
    });
    session.current = active;
    void active.connect();
  }, [dismissRing]);
  const controls = useMemo<Controls>(() => ({
    busy,
    startCall(conversationId, video) { if (!busy) begin(conversationId, video); },
  }), [begin, busy]);

  return <Context.Provider value={controls}>
    {children}
    {(ring || view || notice) && createPortal(<section className={styles.float} aria-label="Castle call">
      {view ? <ActiveCall view={view} mute={() => session.current?.toggleMute()}
        camera={() => session.current?.toggleCamera()} end={() => session.current?.end()}/> :
        ring ? <Incoming key={ring.id} call={ring} answer={() => begin(ring.conversationId, ring.video, ring)}
          decline={() => {
            dismissRing(ring.id);
            void declineCall(ring.id).catch(error => setNotice(error.message));
          }}/> :
        <div className={styles.notice}><PhoneOff size={18}/><span role="status">{notice}</span>
          <button type="button" aria-label="Dismiss call message" onClick={() => setNotice("")}><X size={17}/></button>
        </div>}
    </section>, document.body)}
  </Context.Provider>;
}

function Avatar({ peer }: { peer: CallInfo["peer"] }) {
  return <span aria-hidden className={styles.avatar} style={{ backgroundColor: peer.color }}>{peer.initials}</span>;
}

function Incoming({ call, answer, decline }: { call: CallInfo; answer: () => void; decline: () => void }) {
  useEffect(() => {
    // The visual invitation is always available even if autoplay is blocked.
    if (!window.AudioContext) return;
    let audio: AudioContext | undefined;
    const chime = () => {
      if (!document.hasFocus()) return;
      try {
        audio ??= new AudioContext();
        if (audio.state !== "running") return;
        for (const [offset, frequency] of [[0, 523], [0.17, 659], [0.34, 784]]) {
          const tone = audio.createOscillator();
          const volume = audio.createGain();
          const start = audio.currentTime + offset;
          tone.frequency.value = frequency;
          volume.gain.setValueAtTime(0, start);
          volume.gain.linearRampToValueAtTime(0.045, start + 0.03);
          volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.58);
          tone.connect(volume).connect(audio.destination);
          tone.start(start);
          tone.stop(start + 0.6);
        }
      } catch { /* Audio output is optional for the invitation. */ }
    };
    chime();
    const timer = setInterval(chime, 3600);
    return () => { clearInterval(timer); void audio?.close().catch(() => {}); };
  }, []);
  return <div className={styles.incoming}>
    <div className={styles.person} role="alert">
      <Avatar peer={call.peer}/>
      <div><strong>{call.peer.name}</strong><span>Incoming {call.video ? "video" : "voice"} call</span></div>
    </div>
    <div className={styles.actions}>
      <button type="button" className={styles.decline} aria-label="Decline call" onClick={decline}><PhoneOff/>Decline</button>
      <button type="button" className={styles.answer} aria-label="Answer call" onClick={answer}>
        {call.video ? <Video/> : <Phone/>}Answer
      </button>
    </div>
  </div>;
}

function Screen({ stream, local }: { stream: MediaStream; local?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.srcObject = stream;
    return () => { node.srcObject = null; };
  }, [stream]);
  return <video ref={ref} aria-label={local ? "Your camera" : "Remote camera"}
    className={local ? styles.local : styles.remote} muted autoPlay playsInline/>;
}

function Sound({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const node = ref.current!;
    node.srcObject = stream;
    void node.play().catch(() => { if (node.srcObject) setBlocked(true); });
    return () => { node.srcObject = null; };
  }, [stream]);
  return <>
    <audio ref={ref} autoPlay onPlaying={() => setBlocked(false)}/>
    {blocked && <button type="button" className={styles.sound}
      onClick={() => void ref.current?.play().catch(() => setBlocked(true))}><Volume2 size={16}/>Enable sound</button>}
  </>;
}

function Duration({ since }: { since: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.max(0, Math.floor((Date.now() - since) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return <span className={styles.time}>{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</span>;
}

function ActiveCall({ view, mute, camera, end }: { view: CallView; mute: () => void; camera: () => void; end: () => void }) {
  const [small, setSmall] = useState(false);
  const { call, remote, local, video } = view;
  const sizeLabel = small ? "Expand call" : "Minimize call";
  const micLabel = view.muted ? "Unmute microphone" : "Mute microphone";
  const cameraLabel = view.camera ? "Turn camera off" : "Turn camera on";
  return <div className={styles.active} data-video={video && !small && !!local} data-small={small}>
    <div className={styles.person}>
      {call ? <Avatar peer={call.peer}/> : <span className={styles.avatar}>{video ? <Video/> : <Phone/>}</span>}
      <div>
        <strong>{call?.peer.name ?? (video ? "Video call" : "Voice call")}</strong>
        <span><span role="status">{view.status}</span>{view.started && <Duration since={view.started}/>}</span>
      </div>
      {local && <button type="button" aria-label={sizeLabel} title={sizeLabel} onClick={() => setSmall(!small)}>
        {small ? <Maximize2 size={16}/> : <Minimize2 size={16}/>}
      </button>}
    </div>
    {video && local && !small && <div className={styles.stage}>
      {view.started && view.remoteCamera && remote ? <Screen stream={remote}/> :
        call && <div className={styles.fallback}><Avatar peer={call.peer}/>
          {view.started && <span>Camera off</span>}</div>}
      {view.camera && <Screen local stream={local}/>}
    </div>}
    {remote && <Sound stream={remote}/>}
    <div className={styles.controls}>
      {local && <button type="button" aria-label={micLabel} title={micLabel} aria-pressed={view.muted} onClick={mute}>
        {view.muted ? <MicOff/> : <Mic/>}
      </button>}
      {video && local && <button type="button" aria-label={cameraLabel} title={cameraLabel} aria-pressed={!view.camera} onClick={camera}>
        {view.camera ? <Video/> : <VideoOff/>}
      </button>}
      <button type="button" className={styles.end} title="End call" aria-label="End call" onClick={end}><PhoneOff/></button>
    </div>
  </div>;
}
