"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleDot, EyeOff, Maximize, Mic, MicOff, Minimize, Minus, Phone, PhoneOff, ScreenShare,
  ScreenShareOff, Square, Users, Video, VideoOff, Volume2, X } from "lucide-react";
import type { CallInfo } from "@/lib/calls";
import type { Conversation } from "@/lib/messenger";
import { callTone } from "./call-tone";
import { blockedMessage, callChannel, openCallTab, takeCall, resolveCall, type Destination } from "./call-tab";
import { CallSession, declineCall, type CallView } from "./calls-session";
import type { RecordingState } from "./recording-client";
import styles from "./calls.module.css";

type Props = { viewerId: string; incoming?: CallInfo | null; children: ReactNode };
type Controls = {
  startCall: (chat: Pick<Conversation, "id" | "meeting">, video: boolean) => void;
  startMeeting: (memberIds: string[], name: string, video: boolean) => boolean;
  joinMeeting: (room: CallInfo) => void;
  busy: boolean;
  indicator?: ReactNode;
};
const Context = createContext<Controls>({ startCall: () => {}, startMeeting: () => false, joinMeeting: () => {}, busy: true });
export const useCalls = () => useContext(Context);

export function CallProvider(props: Props) {
  return <Calls key={props.viewerId} {...props}/>;
}

function Calls({ viewerId, incoming, children }: Props) {
  const channel = useRef<BroadcastChannel | null>(null);
  const launched = useRef<ReturnType<typeof openCallTab>>(null);
  const [active, setActive] = useState("");
  const [ignored, setIgnored] = useState("");
  const [notice, setNotice] = useState("");
  const ring = incoming && incoming.id !== ignored && !active ? incoming : null;
  const busy = !!active || !!ring;
  const lastSeen = useRef(0);
  useEffect(() => {
    const calls = callChannel(viewerId);
    if (!calls) return;
    channel.current = calls;
    calls.onmessage = ({ data }) => {
      if (typeof data === "string") return setIgnored(data);
      if (!data?.launchId) return;
      if (data.type === "active") {
        lastSeen.current = Date.now();
        setActive(data.launchId);
      }
      if (data.type === "ended") setActive(id => id === data.launchId ? "" : id);
    };
    calls.postMessage({ type: "check" });
    return () => { channel.current = null; calls.close(); };
  }, [viewerId]);

  // The workspace only observes the tab. It never owns media or sends a hangup.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      const tab = launched.current?.launchId === active ? launched.current.tab : null;
      if (tab?.closed || (channel.current && Date.now() - lastSeen.current > 30_000)) setActive("");
    }, 1500);
    return () => clearInterval(timer);
  }, [active]);
  const dismissRing = useCallback((id: string) => {
    setIgnored(id);
    channel.current?.postMessage(id);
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

  const launch = useCallback((destination: Destination, video: boolean) => {
    const opened = openCallTab(viewerId, destination, video);
    if (!opened) {
      if ("conversationId" in destination) setNotice(blockedMessage);
      return false;
    }
    launched.current = opened;
    lastSeen.current = Date.now();
    setNotice("");
    setActive(opened.launchId);
    if ("answerId" in destination && destination.answerId) dismissRing(destination.answerId);
    return true;
  }, [dismissRing, viewerId]);
  const controls = useMemo<Controls>(() => ({
    busy,
    indicator: active && <span className={styles.inCall} role="status" title="Call in another tab">
      <Phone size={16}/><span>In call</span>
    </span>,
    startCall(chat, video) {
      if (!busy) launch({ conversationId: chat.id, answerId: chat.meeting?.id }, video);
    },
    startMeeting: (memberIds, name, video) => !busy && launch({ memberIds, name }, video),
    joinMeeting(room) {
      if (!busy) launch({ conversationId: null, answerId: room.id }, room.video);
    },
  }), [launch, busy, active]);

  return <Context.Provider value={controls}>
    {children}
    {(ring || notice) && createPortal(<section className={styles.float} aria-label="Castle call">
      {ring && <Incoming key={ring.id} call={ring}
        answer={() => launch(ring.conversationId ? { conversationId: ring.conversationId, answerId: ring.id }
          : { conversationId: null, answerId: ring.id }, ring.video)}
        decline={() => {
          dismissRing(ring.id);
          void declineCall(ring).catch(error => setNotice(error.message));
        }}/>}
      {notice && <div className={styles.notice}><PhoneOff size={18}/><span role="status">{notice}</span>
        <button type="button" aria-label="Dismiss call message" onClick={() => setNotice("")}><X size={17}/></button>
      </div>}
    </section>, document.body)}
  </Context.Provider>;
}

export function CallTab() {
  const session = useRef<CallSession | null>(null);
  const [view, setView] = useState<CallView>();
  const [recording, setRecording] = useState<RecordingState>({});
  const protect = recording.delivering || recording.retry || recording.notice?.owner;
  useEffect(() => {
    if (!protect) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [protect]);
  const [hidden, setHidden] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let channel: BroadcastChannel | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let launchId: string;
    function finish(message?: string) {
      clearInterval(timer);
      channel?.postMessage({ type: "ended", launchId });
      channel?.close();
      channel = null;
      session.current = null;
      setView(undefined);
      setNotice(message || "Call ended");
    }
    function exit() {
      controller.abort();
      if (session.current) session.current.end();
      else if (channel) finish();
    }
    async function connect() {
      // Let a Strict Mode cleanup cancel the first effect before consuming the instruction.
      await Promise.resolve();
      if (controller.signal.aborted) return;
      const pending = takeCall();
      if (!pending) return finish("Start or answer a call from Castle Messages.");
      launchId = pending.launchId;
      channel = callChannel(pending.viewerId);
      if (channel) {
        const announce = () => channel?.postMessage({ type: "active", launchId });
        channel.onmessage = ({ data }) => { if (data?.type === "check") announce(); };
        announce();
        timer = setInterval(announce, 5000);
      }
      const { target, video, groupName, answering } = await resolveCall(pending, controller.signal);
      if (controller.signal.aborted) return;
      session.current = new CallSession(target, video, groupName, answering, setView, finish, setRecording);
      await session.current.connect();
    }
    window.addEventListener("pagehide", exit);
    void connect().catch(error => {
      if (!controller.signal.aborted) finish(error instanceof Error ? error.message : "Could not open the call.");
    });
    return () => {
      window.removeEventListener("pagehide", exit);
      exit();
    };
  }, []);

  const record = () => void session.current?.recording?.start();
  const panel = <RecordingPanel state={recording} stop={() => session.current?.recording?.stop()}/>;
  return <main className={styles.room}>
    <header><span><Phone size={18}/> Castle</span>{view && <span>Keep this tab open to stay connected.</span>}</header>
    {!view ? <div className={styles.result}>
      {notice ? <PhoneOff/> : <Phone/>}
      <h1 role="status">{notice || "Opening call…"}</h1>
      {panel}
      {notice && !recording.delivering && <button onClick={() => window.close()}>Close tab</button>}
    </div> : <>
      {hidden && panel}
      {hidden && <div className={styles.hiddenBar}>
        <Control label="Show Call" action={() => setHidden(false)}>
          {view.muted ? <MicOff/> : <Phone/>}Show Call{view.started && <Duration since={view.started}/>}
        </Control>
        {view.display && <Control label="Stop Sharing" className={styles.share} pressed
          action={() => void session.current?.toggleScreen()}><ScreenShareOff/></Control>}
      </div>}
      <section className={styles.float} data-hidden={hidden} aria-label="Castle call">
        {view.participants.map(person => person.media && <Sound key={person.id} stream={person.media}/>)}
        {!hidden && <ActiveCall view={view} panel={panel}
          record={recording.notice || recording.starting || recording.delivering || recording.retry ? undefined : record}
          mute={() => session.current?.toggleMute()} hide={() => setHidden(true)}
          camera={() => void session.current?.toggleCamera()} share={() => void session.current?.toggleScreen()}
          end={() => session.current?.end()}/>}
      </section>
    </>}
  </main>;
}

function RecordingPanel({ state, stop }: { state: RecordingState; stop: () => void }) {
  const { notice, message, retry } = state;
  if (!notice && !message) return null;
  return <div className={styles.recordPanel} data-live={!!notice} aria-live="polite">
    {notice && <div>
      <strong><CircleDot size={16} aria-hidden/>Recording</strong>
      <button type="button" onClick={stop}>Stop recording</button>
    </div>}
    {message && <div>
      <span role="status">{message}</span>
      {retry && <button type="button" onClick={retry}>Retry delivery</button>}
    </div>}
  </div>;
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

function ActiveCall({ view, mute, camera, share, hide, end, panel, record }: {
  panel: ReactNode; record?: () => void;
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
    {panel}
    {view.startingCamera && <p className={styles.warning} role="status">Waiting for camera access…</p>}
    {view.cameraError && <p className={styles.warning} role="status">{view.cameraError}</p>}
    {view.shareError && <p className={styles.warning} role="status">{view.shareError}</p>}
    <div className={styles.controls}>
      {local && <Control label={view.muted ? "Unmute Microphone" : "Mute Microphone"} pressed={view.muted} action={mute}>
        {view.muted ? <MicOff/> : <Mic/>}
      </Control>}
      {video && local && <Control label={view.startingCamera ? "Cancel Camera Start" : view.camera ? "Turn Camera Off" : "Turn Camera On"}
        pressed={!view.camera} action={camera}>
        {view.startingCamera ? <X/> : view.camera ? <Video/> : <VideoOff/>}
      </Control>}
      {view.started && shareButton}
      {view.started && record && <Control label="Record meeting" action={record} className={styles.record}
        disabled={view.status !== "Connected" || participants.some(p => p.state !== "connected")}>
        <CircleDot/>{!small && <span>Record</span>}
      </Control>}
      <Control label={groupName ? "Leave Meeting" : "End Call"} className={styles.end} action={end}><PhoneOff/></Control>
    </div>
  </div>;
}
