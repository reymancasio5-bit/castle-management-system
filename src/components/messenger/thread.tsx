"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, Bell, BellOff, Info, LockKeyhole, Phone, Pin, PinOff, Search, Video, X } from "lucide-react";
import type { ChatMessage, Conversation } from "@/lib/messenger";
import { useCastle } from "../castle-context";
import { Bubble } from "./bubble";
import { Composer } from "./composer";
import { useCalls } from "./calls";
import { useChat } from "./context";
import { Avatar } from "./directory";
import { chatName, chatRequest, day, isOnline, peer, shortTime, typingText } from "./client";
import s from "./messenger.module.css";

function Details({ chat, close }: { chat: Conversation; close: () => void }) {
  const { contacts, refresh, viewerId, start } = useChat();
  const { notify } = useCastle();
  const [pending, setPending] = useState(false);
  async function save(change: { pinned?: boolean; muted?: boolean }) {
    setPending(true);
    try {
      await chatRequest({ type: "preferences", conversationId: chat.id, ...change });
      await refresh();
    } catch (error) { notify(error instanceof Error ? error.message : "Couldn’t update preferences."); }
    finally { setPending(false); }
  }
  return <aside className={s.details} aria-label="Conversation details">
    <div className={s.topline}><h3>Chat details</h3><button className={s.tool} aria-label="Close details" onClick={close}><X size={18}/></button></div>
    <button className={s.preference} disabled={pending} onClick={() => void save({ pinned: !chat.pinned })}>
      {chat.pinned ? <PinOff size={17}/> : <Pin size={17}/>}{chat.pinned ? "Unpin chat" : "Pin chat"}
    </button>
    <button className={s.preference} disabled={pending} onClick={() => void save({ muted: !chat.muted })}>
      {chat.muted ? <Bell size={17}/> : <BellOff size={17}/>}{chat.muted ? "Unmute messages" : "Mute messages"}
    </button>
    <h4>Members · {chat.memberIds.length}</h4>
    {contacts.filter(c => chat.memberIds.includes(c.id)).map(c => {
      const canOpen = chat.name && c.id !== viewerId;
      const content = <><Avatar contact={c}/><span className={s.label}><strong>{c.name}{c.id === viewerId && " (you)"}</strong><small>{c.team}</small></span></>;
      return canOpen ? <button key={c.id} className={s.item} title={"Message " + c.name} onClick={() =>
        void start([c.id]).catch(error => notify(error.message))}>{content}</button> :
        <div className={s.item} key={c.id}>{content}</div>;
    })}
  </aside>;
}

function Timeline({ chat, search, onReply, onEdit }: {
  chat: Conversation; search: string; onReply: (item: ChatMessage) => void; onEdit: (item: ChatMessage) => void;
}) {
  const { viewerId, contacts, page, markVisible, refresh } = useChat();
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const bottom = useRef(true);
  const [expanded, setExpanded] = useState(false);
  const history = useInfiniteQuery({
    queryKey: ["chat-history", viewerId, chat.id, search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => chatRequest({ type: "history", conversationId: chat.id,
      before: pageParam, search: search || undefined }, [], signal),
    getNextPageParam: last => last.hasMore ? last.messages[0]?.id : undefined,
    initialData: !search && page ? { pages: [page], pageParams: [undefined] } : undefined,
    enabled: !!search || expanded, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const { refetch } = history;
  const previous = useRef(chat.version);
  useEffect(() => {
    if (previous.current !== chat.version && (expanded || search)) void refetch();
    previous.current = chat.version;
  }, [chat.version, expanded, search, refetch]);
  const pages = search || expanded ? history.data?.pages : page ? [page] : undefined;
  const items = pages ? [...pages].reverse().flatMap(p => p.messages) : [];
  const last = items.at(-1);
  const lastId = last?.id;
  const isMine = last?.senderId === viewerId;
  const latest = chat.latest?.id;
  const lastOwn = items.findLast(m => m.senderId === viewerId && !m.deleted);
  const readers = lastOwn ? chat.memberIds.filter(id => id !== viewerId && BigInt(chat.readThrough[id] || 0) >= BigInt(lastOwn.id)) : [];

  useLayoutEffect(() => {
    if (!search && isMine) bottom.current = true;
    if (bottom.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [lastId, search, isMine]);
  useEffect(() => {
    const node = scroll.current;
    if (!node || !content.current) return;
    const reposition = () => { if (bottom.current) node.scrollTop = node.scrollHeight; };
    const resize = new ResizeObserver(reposition);
    resize.observe(node);
    resize.observe(content.current);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    function confirmVisible() {
      if (!search && !away && lastId && lastId === latest && chat.unread) markVisible(chat.id, lastId);
    }
    confirmVisible();
    document.addEventListener("visibilitychange", confirmVisible);
    return () => document.removeEventListener("visibilitychange", confirmVisible);
  }, [chat.id, chat.unread, lastId, latest, markVisible, search, away]);

  async function earlier() {
    // Anchor the visible message even when the platform disables scroll anchoring.
    const node = scroll.current;
    if (!node) return;
    const offset = node.scrollHeight - node.scrollTop;
    bottom.current = false;
    setExpanded(true);
    if (!expanded && !search) await history.refetch();
    await history.fetchNextPage();
    requestAnimationFrame(() => { node.scrollTop = node.scrollHeight - offset; });
  }
  async function change(messageId: string, emoji?: string) {
    if (emoji) await chatRequest({ type: "react", conversationId: chat.id, messageId, emoji });
    else await chatRequest({ type: "delete", conversationId: chat.id, messageId });
    await refresh();
  }
  const other = peer(chat, contacts, viewerId);
  const name = chatName(chat, contacts, viewerId);
  return <div className={s.viewport}>
    <div className={s.timeline} ref={scroll} role="log" aria-label="Message history" aria-live="polite"
      onScroll={({ currentTarget: node }) => {
        bottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 65;
        setAway(!bottom.current);
      }}>
      <div ref={content}>
        {pages?.at(-1)?.hasMore && <button className={s.more} disabled={history.isFetching} onClick={() => void earlier()}>
          {history.isFetching ? "Loading…" : "Load earlier messages"}
        </button>}
        {history.isError && <p className={s.note}>Couldn’t load message history. <button onClick={() => void refetch()}>Try again</button></p>}
        {!pages && !history.isError && <p className={s.note}>Loading messages…</p>}
        {pages && !items.length && (search ? <p className={s.note}>No messages match your search.</p> :
          <div className={s.beginning}><Avatar contact={other} large unavailable={!!chat.unavailableName}/><h3>{name}</h3>
            <p>{chat.name ? chat.memberIds.length + " members" : other?.team}</p>
            <small>{chat.name ? "Only members of this group can see these messages." : "Only the two of you can see this conversation."}</small>
          </div>)}
        {items.map((item, index) => {
          const previous = items[index - 1];
          const newDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(item.createdAt).toDateString();
          const grouped = !newDay && previous.senderId === item.senderId && Date.parse(item.createdAt) - Date.parse(previous.createdAt) < 180000;
          return <Fragment key={item.id}>
            {newDay && <div className={s.day}>{day(item.createdAt)}</div>}
            <Bubble message={item} own={item.senderId === viewerId} grouped={grouped} groupChat={!!chat.name}
              contacts={contacts} viewerId={viewerId} unavailableName={chat.unavailableName}
              seenBy={item.id === lastOwn?.id && !search ? readers : []}
              onReply={() => onReply(item)} onEdit={() => onEdit(item)}
              onDelete={() => change(item.id)} onReact={emoji => change(item.id, emoji)}/>
          </Fragment>;
        })}
      </div>
    </div>
    {away && !search && <button className={s.jump} aria-label="Jump to latest message" onClick={() => {
      if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    }}><ArrowDown size={16}/>{!!chat.unread && chat.unread}</button>}
  </div>;
}

export function Thread({ chat }: { chat: Conversation }) {
  const { contacts, viewerId, open, refresh, showSent, error } = useChat();
  const { startCall, busy } = useCalls();
  const [panel, setPanel] = useState<"search" | "info" | null>(null);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [reply, setReply] = useState<ChatMessage>();
  const [edit, setEdit] = useState<ChatMessage>();
  const lastTyping = useRef(0);
  const retry = useRef<{ key: string; nonce: string; files: File[] } | null>(null);
  const other = peer(chat, contacts, viewerId);
  const name = chatName(chat, contacts, viewerId);
  const typing = typingText(chat, contacts);
  const readOnly = !!chat.unavailableName;
  const meeting = chat.meeting;
  const voiceAction = chat.name ? "Voice meeting" : "Voice call";
  const videoAction = chat.name ? "Video meeting" : "Video call";
  const cannotCall = busy || readOnly || chat.memberIds.length < 2;
  const status = readOnly ? "Read-only" : chat.name ? chat.memberIds.length + " members" : isOnline(other) ? "Active now" :
    other?.lastActive ? "Last active " + shortTime(other.lastActive) : other?.team;
  function closePanel() { setPanel(null); setSearch(""); setTerm(""); }
  function cancel() { setEdit(undefined); setReply(undefined); }
  async function send(body: string, files: File[]) {
    if (edit) {
      await chatRequest({ type: "edit", conversationId: chat.id, messageId: edit.id, body });
    } else {
      const key = JSON.stringify([body, reply?.id]);
      if (!retry.current || retry.current.key !== key || retry.current.files.length !== files.length ||
          files.some((f, i) => retry.current?.files[i] !== f)) {
        retry.current = { key, files, nonce: crypto.randomUUID() };
      }
      const result = await chatRequest({ type: "send", conversationId: chat.id, nonce: retry.current.nonce, body, replyTo: reply?.id }, files);
      await showSent(result.message);
      retry.current = null;
    }
    cancel();
    if (panel === "search") closePanel();
    void refresh();
  }
  return <section className={s.thread} aria-label={"Conversation with " + name} onKeyDown={event => {
    if (event.key === "Escape" && panel && !event.defaultPrevented) {
      event.preventDefault();
      closePanel();
    }
  }} onPointerDown={event => {
    if (panel === "info" && event.target instanceof Element && !event.target.closest("." + s.details + ", header")) closePanel();
  }}>
    <header className={s.chatHead}>
      <button className={s.back} onClick={() => open()} aria-label="Back to messages"><ArrowLeft size={19}/></button>
      <button className={s.identity} onClick={() => { closePanel(); if (panel !== "info") setPanel("info"); }}>
        <Avatar contact={other} unavailable={readOnly}/><span className={s.label}><strong>{name}</strong>
          <small data-typing={!!typing}>{error ? "Reconnecting…" : typing || status}</small>
        </span>
      </button>
      {meeting && !busy ?
        <button className={s.join} title={meeting.video ? "Join video meeting" : "Join voice meeting"}
          aria-label="Join meeting" onClick={() => startCall(chat, meeting.video)}>
          {meeting.video ? <Video size={16}/> : <Phone size={16}/>}Join
        </button> :
        <>
          <button className={s.call} title={voiceAction} aria-label={voiceAction} disabled={cannotCall}
            onClick={() => startCall(chat, false)}><Phone size={18}/></button>
          <button className={s.call} title={videoAction} aria-label={videoAction} disabled={cannotCall}
            onClick={() => startCall(chat, true)}><Video size={20}/></button>
        </>}
      <button className={s.tool} title="Find messages" aria-label="Find messages" aria-expanded={panel === "search"}
        onClick={() => { closePanel(); if (panel !== "search") setPanel("search"); }}><Search size={18}/></button>
      <button className={s.tool} title="Chat details" aria-label="Chat details" aria-expanded={panel === "info"}
        onClick={() => { closePanel(); if (panel !== "info") setPanel("info"); }}><Info size={18}/></button>
    </header>
    {panel === "search" && <form className={s.find} onSubmit={e => { e.preventDefault(); setTerm(search.trim()); }}>
      <Search size={16}/><input autoFocus aria-label="Search this chat" placeholder="Search messages or file names"
        value={search} maxLength={120} onChange={e => { setSearch(e.target.value); if (!e.target.value) setTerm(""); }}
        onKeyDown={e => { if (e.key === "Escape") closePanel(); }}/>
      <button type="submit">Search</button><button type="button" aria-label="Close search" onClick={closePanel}><X size={17}/></button>
    </form>}
    <Timeline chat={chat} key={term} search={term}
      onEdit={item => { cancel(); setEdit(item); }} onReply={item => { cancel(); setReply(item); }}/>
    {readOnly ? <p className={s.readOnly} role="status"><LockKeyhole size={17}/>
      This member is unavailable. You can still read and search past messages.
    </p> : <Composer viewerId={viewerId} conversationId={chat.id} contacts={contacts} reply={reply} edit={edit}
      onCancel={cancel} onSend={send} onTyping={() => {
        if (Date.now() - lastTyping.current < 2500) return;
        lastTyping.current = Date.now();
        void chatRequest({ type: "typing", conversationId: chat.id }).catch(() => {});
      }}/>}
    {panel === "info" && <Details chat={chat} close={closePanel}/>}
  </section>;
}
