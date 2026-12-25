"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { EyeOff, Maximize, Mic, MicOff, Minimize, Minus, Phone, PhoneOff, ScreenShare,
  ScreenShareOff, Square, Users, Video, VideoOff, Volume2, X } from "lucide-react";
import type { CallInfo } from "@/lib/calls";
import type { Conversation } from "@/lib/messenger";
import { callTone } from "./call-tone";
import { CallSession, declineCall, type CallView } from "./calls-session";
import styles from "./calls.module.css";

type Props = { viewerId: string; incoming?: CallInfo | null; children: ReactNode };
type Controls = { startCall: (chat: Pick<Conversation, "id" | "name" | "meeting">, video: boolean) => void; busy: boolean; indicator?: ReactNode };
const Context = createContext<Controls>({ startCall: () => {}, busy: true });
export const useCalls = () => useContext(Context);

export function CallProvider(props: Props) {
  return <Calls key={props.viewerId} {...props}/>;
}

function Calls({ viewerId, incoming, children }: Props) {
  const session = useRef<CallSession | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const [view, setView] = useState<CallView>();
  const [hidden, setHidden] = useState(false);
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

  const begin = useCallback((conversationId: string, video: boolean, groupName?: string, answering?: CallInfo) => {
    if (session.current) return;
    if (answering) dismissRing(answering.id);
    setNotice("");
    const active = new CallSession(conversationId, video, groupName, answering, setView, message => {
      session.current = null;
      setHidden(false);
      setView(undefined);
      setNotice(message ?? "");
    });
    session.current = active;
    void active.connect();
  }, [dismissRing]);
  const { started, muted, display } = view ?? {};
  const controls = useMemo<Controls>(() => ({
    busy,
    indicator: hidden && <div className={styles.hiddenBar}>
      <Control label="Show Call" action={() => setHidden(false)}>
        {muted ? <MicOff/> : <Phone/>}
        {started && <Duration since={started}/>}
      </Control>
      {display && <Control label="Stop Sharing" className={styles.share} pressed
        action={() => void session.current?.toggleScreen()}><ScreenShareOff/></Control>}
    </div>,
    startCall(chat, video) {
      if (!busy) begin(chat.id, video, chat.name ?? undefined, chat.meeting ?? undefined);
    },
  }), [begin, busy, hidden, started, muted, display]);

  return <Context.Provider value={controls}>
    {children}
    {(ring || view || notice) && createPortal(<section className={styles.float} data-hidden={hidden} aria-label="Castle call">
      {view ? <>
        {view.participants.map(person => person.media && <Sound key={person.id} stream={person.media}/>)}
        {!hidden && <ActiveCall view={view} mute={() => session.current?.toggleMute()} hide={() => setHidden(true)}
          camera={() => session.current?.toggleCamera()} share={() => void session.current?.toggleScreen()}
          end={() => session.current?.end()}/>}
      </> :
        ring ? <Incoming key={ring.id} call={ring} answer={() => begin(ring.conversationId, ring.video, ring.groupName, ring)}
          decline={() => {
            dismissRing(ring.id);
            void declineCall(ring).catch(error => setNotice(error.message));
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
    const chime = callTone(false);
    chime?.start();
    return () => chime?.stop();
  }, []);
  const group = call.groupName;
  const kind = call.video ? "video" : "voice";
  return <div className={styles.incoming}>
    <div className={styles.person} role="alert">
      <Avatar peer={call.peer}/>
      <div><strong>{group ?? call.peer.name}</strong>
        <span>{group ? call.peer.name + " invited you to a " + kind + " meeting" : "Incoming " + kind + " call"}</span>
      </div>
    </div>
    <div className={styles.actions}>
      <button type="button" className={styles.decline} aria-label={group ? "Decline meeting" : "Decline call"} onClick={decline}>
        <PhoneOff/>Decline
      </button>
      <button type="button" className={styles.answer} aria-label={group ? "Join meeting" : "Answer call"} onClick={answer}>
        {call.video ? <Video/> : <Phone/>}{group ? "Join" : "Answer"}
      </button>
    </div>
  </div>;
}

function Screen({ stream, local, display }: { stream: MediaStream; local?: boolean; display?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.srcObject = stream;
    return () => { node.srcObject = null; };
  }, [stream]);
  const label = display ? (local ? "Your screen" : "Shared screen") : (local ? "Your camera" : "Remote camera");
  return <video ref={ref} aria-label={label} data-mirror={local && !display} muted autoPlay playsInline/>;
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
      onClick={() => void ref.current?.play().catch(() => setBlocked(true))}><Volume2 size={16}/>Enable Sound</button>}
  </>;
}

function Duration({ since }: { since: number }) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.floor((Date.now() - since) / 1000)));
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.max(0, Math.floor((Date.now() - since) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return <span className={styles.time}>{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</span>;
}

function Stage({ view }: { view: CallView }) {
  const { display, video, local, participants, groupName } = view;
  const shares = participants.filter(person => person.screen);
  const presenting = !!display || !!shares.length;
  const gallery = !!groupName || presenting;
  const count = participants.length + (gallery ? 1 : 0);
  return <div className={styles.stage} data-presenting={presenting}>
    {presenting && <div className={styles.presentations} data-many={shares.length + Number(!!display) > 1}>
      {shares.map(person => <div className={styles.tile} key={person.id}>
        <Screen stream={person.screen!} display/>
        <span className={styles.caption}><ScreenShare size={14}/>{person.peer.name}</span>
      </div>)}
      {display && <div className={styles.tile}>
        <Screen stream={display} display local/>
        <span className={styles.caption}><ScreenShare size={14}/>Your Screen</span>
      </div>}
    </div>}
    <div className={styles.people} data-count={Math.min(count, 5)}>
      {participants.map(person => {
        const connected = person.state === "connected";
        return <div className={styles.tile} key={person.id}>
          {connected && person.camera && person.media ? <Screen stream={person.media}/> :
            <div className={styles.fallback}><Avatar peer={person.peer}/>
              {connected && video && <span>Camera Off</span>}
            </div>}
          {gallery && <span className={styles.caption}>
            {person.peer.name}{!connected && (person.state === "failed" ? " · Unavailable" : " · Connecting…")}
          </span>}
        </div>;
      })}
      {gallery && <div className={styles.tile}>
        {local && view.camera ? <Screen local stream={local}/> :
          <span className={styles.avatar}>{view.muted ? <MicOff/> : <Mic/>}</span>}
        <span className={styles.caption}>{view.muted && <MicOff size={14}/>}You</span>
      </div>}
      {!gallery && !count && view.call && <div className={styles.tile}><Avatar peer={view.call.peer}/></div>}
    </div>
    {!gallery && local && view.camera && <div className={styles.preview}><Screen local stream={local}/></div>}
  </div>;
}

function Control({ label, action, children, pressed, disabled, className }: {
  label: string; action: () => void; children: ReactNode; pressed?: boolean; disabled?: boolean; className?: string;
}) {
  return <button type="button" aria-label={label} title={label} onClick={action}
    aria-pressed={pressed} disabled={disabled} className={className}>{children}</button>;
}

type Mode = "normal" | "minimized" | "maximized";

function ActiveCall({ view, mute, camera, share, hide, end }: {
  view: CallView; mute: () => void; camera: () => void; share: () => void; hide: () => void; end: () => void;
}) {
  const [mode, setMode] = useState<Mode>("normal");
  const small = mode === "minimized";
  const full = mode === "maximized";
  const { call, local, video, groupName, participants, display } = view;
  const stage = !!local && !small && (full || video || !!groupName || !!display || participants.some(p => p.screen));
  const shareLabel = display ? "Stop sharing" : view.choosingScreen ? "Choosing screen…" : "Share screen";
  const shareButton = <Control label={shareLabel} action={share} pressed={!!display}
    disabled={!display && !!view.choosingScreen} className={styles.share}>
    {display ? <ScreenShareOff/> : <ScreenShare/>}{display && !small && <span>Stop Sharing</span>}
  </Control>;
  return <div className={styles.active} data-stage={stage} data-mode={mode} onKeyDown={event => {
    if (event.key === "Escape" && full) {
      event.stopPropagation();
      setMode("normal");
    }
  }}>
    <div className={styles.person}>
      {groupName ? <span className={styles.avatar}><Users size={21}/></span> : call ? <Avatar peer={call.peer}/> :
        <span className={styles.avatar}>{video ? <Video/> : <Phone/>}</span>}
      <div>
        <strong>{groupName ?? call?.peer.name ?? (video ? "Video call" : "Voice call")}</strong>
        <span><span role="status">{view.status}</span>{view.started && <Duration since={view.started}/>}
          {groupName && view.started && !small && <span>{participants.length + 1} people</span>}
        </span>
      </div>
      <div className={styles.window}>
        <Control label="Hide Call" action={hide}><EyeOff/></Control>
        <Control label={small ? "Expand Call" : "Minimize Call"} action={() => setMode(small ? "normal" : "minimized")}>
          {small ? <Square/> : <Minus/>}
        </Control>
        <Control label={full ? "Restore Call" : "Maximize Call"} action={() => setMode(full ? "normal" : "maximized")}>
          {full ? <Minimize/> : <Maximize/>}
        </Control>
      </div>
    </div>
    {stage && <Stage view={view}/>}
    {view.shareError && <p className={styles.warning} role="status">{view.shareError}</p>}
    <div className={styles.controls}>
      {local && <Control label={view.muted ? "Unmute Microphone" : "Mute Microphone"} pressed={view.muted} action={mute}>
        {view.muted ? <MicOff/> : <Mic/>}
      </Control>}
      {video && local && <Control label={view.camera ? "Turn Camera Off" : "Turn Camera On"} pressed={!view.camera} action={camera}>
        {view.camera ? <Video/> : <VideoOff/>}
      </Control>}
      {view.started && shareButton}
      <Control label={groupName ? "Leave Meeting" : "End Call"} className={styles.end} action={end}><PhoneOff/></Control>
    </div>
  </div>;
}
