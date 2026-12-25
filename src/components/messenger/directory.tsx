"use client";

import { useState, type ReactNode } from "react";
import { Archive, BellOff, Check, LockKeyhole, MessageCirclePlus, MessagesSquare, Phone, Pin, Search, SquarePen, UserRoundMinus, Users, Video, X } from "lucide-react";
import { chatGroupLimit, type ChatContact, type Conversation } from "@/lib/messenger";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { useChat } from "./context";
import { useCalls } from "./calls";
import { blockedMessage } from "./call-tab";
import { ChatActions } from "./manage";
import { chatName, isOnline, peer, shortTime, typingText } from "./client";
import s from "./messenger.module.css";

export function Avatar({ contact, large = false, unavailable = false }: { contact?: ChatContact; large?: boolean; unavailable?: boolean }) {
  const Fallback = unavailable ? UserRoundMinus : Users;
  return <span aria-hidden className={s.avatar} data-large={large}
    style={contact ? { backgroundColor: contact.color } : undefined}>
    {contact ? contact.initials.slice(0, 2) : <Fallback size={large ? 30 : 20}/>}
    {isOnline(contact) && <i/>}
  </span>;
}

function SearchField({ value, setValue, label }: { value: string; setValue: (v: string) => void; label: string }) {
  return <label className={s.search}>
    <Search size={16} aria-hidden/>
    <input aria-label={label} placeholder={label} value={value} onChange={e => setValue(e.target.value)} maxLength={120}/>
    {value && <button aria-label="Clear search" type="button" onClick={() => setValue("")}><X size={15}/></button>}
  </label>;
}

function matches(person: ChatContact, search: string) {
  return (person.name + " " + person.team).toLowerCase().includes(search.trim().toLowerCase());
}

export function NewConversation({ children, className, label = "New message", meeting = false }: {
  children: ReactNode; className: string; label?: string; meeting?: boolean;
}) {
  const { contacts, viewerId, start } = useChat();
  const { startMeeting, busy } = useCalls();
  const [video, setVideo] = useState(false);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const people = contacts.filter(p => p.id !== viewerId);
  const results = people.filter(person => matches(person, search));
  const missing = selected.some(id => !people.some(person => person.id === id));
  const group = meeting || selected.length > 1;
  const canSubmit = !loading && !missing && selected.length > 0 && (!group || !!name.trim()) &&
    (!meeting || (selected.length >= 2 && !busy));
  function toggle(id: string) {
    setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  }
  async function submit() {
    if (!canSubmit) return;
    if (meeting) {
      if (startMeeting(selected, name.trim(), video)) setOpen(false);
      else setError(blockedMessage);
      return;
    }
    setLoading(true);
    try {
      await start(selected, group ? name.trim() : undefined);
      setOpen(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t start this conversation.");
    } finally { setLoading(false); }
  }
  return <>
    <button type="button" className={className} aria-label={label} title={label} disabled={meeting && busy} onClick={() => {
      setName(""); setSelected([]); setSearch(""); setError(""); setVideo(false); setOpen(true);
    }}>{children}</button>
    <Dialog open={open} onOpenChange={value => { if (!loading) setOpen(value); }}>
      <DialogContent className={s.create}>
        <DialogTitle>{meeting ? "New meeting" : group ? "New Group" : "New Message"}</DialogTitle>
        <DialogDescription>{meeting
          ? `Select 2–${chatGroupLimit - 1} teammates for a one-time meeting. No group chat will be created.`
          : "Choose a teammate or select several people for a group."}</DialogDescription>
        {meeting && <div className={s.meetingType} role="group" aria-label="Meeting type">
          <button type="button" aria-pressed={!video} disabled={loading} onClick={() => setVideo(false)}><Phone size={16}/>Voice</button>
          <button type="button" aria-pressed={video} disabled={loading} onClick={() => setVideo(true)}><Video size={17}/>Video</button>
        </div>}
        {group && <input className={s.groupName} value={name} maxLength={80} disabled={loading} onChange={event => setName(event.target.value)}
          aria-label={meeting ? "Meeting name" : "Group name"} placeholder={meeting ? "Meeting name" : "Group name"}/>}
        <SearchField label="Search Teammates" value={search} setValue={setSearch}/>
        {!!selected.length && <div className={s.tags}>{people.filter(p => selected.includes(p.id)).map(p =>
          <button key={p.id} disabled={loading} onClick={() => toggle(p.id)} aria-label={"Remove " + p.name}>{p.name}<X size={13}/></button>)}</div>}
        <div className={s.options}>
          {results.map(person => <button key={person.id} className={s.item} aria-pressed={selected.includes(person.id)}
            disabled={loading || (!selected.includes(person.id) && selected.length >= chatGroupLimit - 1)}
            aria-label={person.name} onClick={() => toggle(person.id)}>
            <Avatar contact={person}/><span className={s.label}><strong>{person.name}</strong><small>{person.team}</small></span>
            <span className={s.checkbox}>{selected.includes(person.id) && <Check size={14}/>}</span>
          </button>)}
          {!results.length && <p className={s.note}>{people.length ? "No matching teammates." : "Teammates appear here after they register."}</p>}
        </div>
        {error && <p className={s.error} role="alert">{error}</p>}
        {missing && <p className={s.note} role="alert">A selected teammate is unavailable.{" "}
          <button type="button" onClick={() => setSelected(selected.filter(id => people.some(p => p.id === id)))}>
            Remove Unavailable Members
          </button></p>}
        <div className={s.submit}><span aria-live="polite">{meeting && selected.length
          ? (selected.length + 1) + " people including you"
          : selected.length ? selected.length + " selected" : "Only registered members"}</span>
          <button className={s.primary} disabled={!canSubmit} onClick={() => void submit()}>
            {loading ? "Opening…" : meeting ? "Start meeting" : group ? "Create Group" : "Start Chat"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}

function ChatRow({ chat }: {chat: Conversation}) {
  const { contacts, viewerId, activeId, archiveId, open } = useChat();
  const other = peer(chat, contacts, viewerId);
  const name = chatName(chat, contacts, viewerId);
  const latest = chat.latest;
  const author = latest && (latest.senderId === viewerId ? "You" :
    chat.name ? contacts.find(person => person.id === latest.senderId)?.name.split(" ")[0] : "");
  const typing = typingText(chat, contacts);
  return <div className={s.chatRow}>
    <button className={s.item} data-unread={!!chat.unread} aria-current={activeId === chat.id && archiveId !== chat.id ? "true" : undefined}
      onClick={() => open(chat.id)} aria-label={"Open chat with " + name}>
      <Avatar contact={other} unavailable={!!chat.unavailableName}/>
      <span className={s.label}>
        <span className={s.line}><strong>{name}</strong>
          {chat.unavailableName && <LockKeyhole size={13} aria-label="Read-only"/>}
          {chat.muted && <BellOff size={13} aria-label="Muted"/>}
          {latest && <time dateTime={latest.createdAt}>{shortTime(latest.createdAt)}</time>}
        </span>
        <span className={s.line}>
          <small data-typing={!!typing}>{typing || (latest ? (author ? author + ": " : "") + latest.body :
            chat.unavailableName ? "Conversation history" : "Start the conversation")}</small>
          {!!chat.unread && <span className="chat-counter" data-muted={chat.muted}>{chat.unread > 99 ? "99+" : chat.unread}</span>}
        </span>
      </span>
    </button>
    <div className={s.rowActions}><ChatActions chat={chat} compact/></div>
  </div>;
}

function QuickStart({ contact, compact }: { contact: ChatContact; compact?: boolean }) {
  const { start } = useChat();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  return <>
    <button className={compact ? s.suggestion : s.item} title={contact.name} aria-label={"Message " + contact.name} disabled={pending}
      onClick={async () => {
        setPending(true);
        try { await start([contact.id]); }
        catch (error) { setError(error instanceof Error ? error.message : "Couldn’t open this chat."); }
        finally { setPending(false); }
      }}>
      <Avatar contact={contact}/>
      {compact ? <span>{contact.name.split(" ")[0]}</span> :
        <span className={s.label}><strong>{contact.name}</strong><small>{contact.team}</small></span>}
    </button>
    {error && <p role="alert" className={s.error}>{error}</p>}
  </>;
}

export function Directory() {
  const { contacts, conversations, meetings, viewerId, loading, error, filter, setFilter, open, archiveId } = useChat();
  const { busy, joinMeeting } = useCalls();
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const archived = filter === "Archived";
  const rooms = filter === "All" ? meetings.filter(room => room.groupName?.toLowerCase().includes(term)) : [];
  const matchesName = (chat: Conversation) => chatName(chat, contacts, viewerId).toLowerCase().includes(term);
  const messageArchives = archived ? conversations.filter(chat => chat.archivedCount && matchesName(chat)) : [];
  const chats = conversations.filter(chat => !!chat.archived === archived && matchesName(chat) &&
    (filter === "Groups" ? chat.name : filter === "Unread" ? chat.unread : true))
    .sort((a, b) => (b.latest?.createdAt ?? "").localeCompare(a.latest?.createdAt ?? ""));
  const pinned = chats.filter(chat => chat.pinned);
  const rest = chats.filter(chat => !chat.pinned);
  const existing = new Set(conversations.filter(c => !c.name).flatMap(c => c.memberIds));
  const available = filter === "All" ? contacts.filter(person => person.id !== viewerId && !existing.has(person.id) && matches(person, term)) : [];
  return <section className={s.directory} aria-label="Conversations">
    <div className={s.directoryHead}>
      <div className={s.topline}><h2>Messages</h2>
        <NewConversation className={s.meet} label="New meeting" meeting><Video size={16}/>Meet</NewConversation>
        <NewConversation className={s.compose}><SquarePen size={18}/></NewConversation>
      </div>
      <SearchField label="Search Chats Or People" value={search} setValue={setSearch}/>
      <div className={s.tabs} role="group" aria-label="Filter conversations">
        {["All", "Unread", "Groups", "Archived"].map(item => <button key={item} aria-pressed={filter === item}
          onClick={() => setFilter(item)}>{item}</button>)}
      </div>
    </div>
    <div className={s.results}>
      {!!rooms.length && <h3>Live meetings</h3>}
      {rooms.map(room => <button key={room.id} className={s.item} disabled={busy}
        aria-label={"Join " + room.groupName} onClick={() => joinMeeting(room)}>
        <span className={s.avatar}>{room.video ? <Video/> : <Phone/>}</span>
        <span className={s.label}><strong>{room.groupName}</strong><small>Join {room.video ? "video" : "voice"} meeting</small></span>
      </button>)}
      {error && <p className={s.error} role="status">Can’t update messages. Reconnecting…</p>}
      {archived && !!chats.length && <h3><Archive size={14}/>Archived Chats</h3>}
      {!archived && !!pinned.length && <h3><Pin size={13}/>Pinned</h3>}
      {pinned.map(c => <ChatRow key={c.id} chat={c}/>)}
      {!archived && !!rest.length && !!pinned.length && <h3>Recent</h3>}
      {rest.map(c => <ChatRow key={c.id} chat={c}/>)}
      {!!messageArchives.length && <h3><Archive size={14}/>Archived Messages</h3>}
      {messageArchives.map(chat => {
        const name = chatName(chat, contacts, viewerId);
        return <button key={chat.id} className={s.item} aria-label={"View archived messages in " + name}
          aria-current={archiveId === chat.id ? "true" : undefined} onClick={() => open(chat.id, true)}>
          <Avatar contact={peer(chat, contacts, viewerId)} unavailable={!!chat.unavailableName}/>
          <span className={s.label}><strong>{name}</strong>
            <small>{chat.archivedCount} archived {chat.archivedCount === 1 ? "message" : "messages"}</small>
          </span>
        </button>;
      })}
      {!!available.length && <h3>{term ? "People" : "Start A Chat"}</h3>}
      {available.map(person => <QuickStart key={person.id} contact={person}/>)}
      {!rooms.length && !chats.length && !messageArchives.length && !available.length && !error && <p className={s.note}>{loading ? "Loading…" : term ? "No matches found." :
        archived ? "Chats and messages you archive will appear here." :
        filter === "Unread" ? "You’re all caught up." : filter === "Groups" ? "No group chats yet." : "No conversations yet."}</p>}
    </div>
  </section>;
}

export function StartPanel() {
  const { contacts, viewerId, loading, error, activeId, open } = useChat();
  const others = contacts.filter(person => person.id !== viewerId);
  const missing = activeId && !loading;
  return <div className={s.welcome} aria-busy={loading}>
    <span className={s.hero}><MessagesSquare size={34} strokeWidth={1.7}/></span>
    <h2>{loading ? "Opening messages…" : missing ? "Conversation Unavailable" : error ? "Reconnecting…" : "Your Messages"}</h2>
    <p>{error || (missing ? "Choose another chat to continue." : !others.length && !loading ?
      "You can start chatting once another teammate registers with Castle." : "Select a conversation or start a new one with your team.")}</p>
    {missing && <button className={s.primary} onClick={() => open()}>Back To Messages</button>}
    {!loading && !missing && !!others.length && <><NewConversation className={s.primary} label="Start A New Conversation">
      <MessageCirclePlus size={17}/>New Message
    </NewConversation>
    <div className={s.suggestions}>
      {others.slice(0, 4).map(p => <QuickStart key={p.id} contact={p} compact/>)}
    </div></>}
  </div>;
}
