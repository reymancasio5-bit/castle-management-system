"use client";

import { useState, type ReactNode } from "react";
import { Archive, BellOff, Check, LockKeyhole, MessageCirclePlus, MessagesSquare, Pin, Search, SquarePen, UserRoundMinus, Users, X } from "lucide-react";
import { chatGroupLimit, type ChatContact, type Conversation } from "@/lib/messenger";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { useChat } from "./context";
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

export function NewConversation({ children, className, label = "New message" }: {
  children: ReactNode; className: string; label?: string;
}) {
  const { contacts, viewerId, start } = useChat();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const people = contacts.filter(p => p.id !== viewerId);
  const results = people.filter(person => matches(person, search));
  const missing = selected.some(id => !people.some(person => person.id === id));
  const group = selected.length > 1;
  function toggle(id: string) {
    setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  }
  async function submit() {
    setLoading(true);
    try {
      await start(selected, group ? name.trim() : undefined);
      setOpen(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t start this conversation.");
    } finally { setLoading(false); }
  }
  return <>
    <button type="button" className={className} aria-label={label} title={label} onClick={() => {
      setName(""); setSelected([]); setSearch(""); setError(""); setOpen(true);
    }}>{children}</button>
    <Dialog open={open} onOpenChange={value => { if (!loading) setOpen(value); }}>
      <DialogContent className={s.create}>
        <DialogTitle>{group ? "New group" : "New message"}</DialogTitle>
        <DialogDescription>Choose a teammate or select several people for a group.</DialogDescription>
        <SearchField label="Search teammates" value={search} setValue={setSearch}/>
        {!!selected.length && <div className={s.tags}>{people.filter(p => selected.includes(p.id)).map(p =>
          <button key={p.id} onClick={() => toggle(p.id)} aria-label={"Remove " + p.name}>{p.name}<X size={13}/></button>)}</div>}
        {group && <input className={s.groupName} value={name} maxLength={80} onChange={event => setName(event.target.value)}
          aria-label="Group name" placeholder="Group name"/>}
        <div className={s.options}>
          {results.map(person => <button key={person.id} className={s.item} aria-pressed={selected.includes(person.id)}
            disabled={!selected.includes(person.id) && selected.length >= chatGroupLimit - 1}
            aria-label={person.name} onClick={() => toggle(person.id)}>
            <Avatar contact={person}/><span className={s.label}><strong>{person.name}</strong><small>{person.team}</small></span>
            <span className={s.checkbox}>{selected.includes(person.id) && <Check size={14}/>}</span>
          </button>)}
          {!results.length && <p className={s.note}>{people.length ? "No matching teammates." : "Teammates appear here after they register."}</p>}
        </div>
        {error && <p className={s.error} role="alert">{error}</p>}
        {missing && <p className={s.note} role="alert">A selected teammate is unavailable.{" "}
          <button type="button" onClick={() => setSelected(selected.filter(id => people.some(p => p.id === id)))}>
            Remove unavailable members
          </button></p>}
        <div className={s.submit}><span>{selected.length ? selected.length + " selected" : "Only registered members"}</span>
          <button className={s.primary} disabled={missing || !selected.length || (group && !name.trim()) || loading} onClick={() => void submit()}>
            {loading ? "Opening…" : group ? "Create group" : "Start chat"}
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
  const { contacts, conversations, viewerId, loading, full, error, filter, setFilter, open, archiveId } = useChat();
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const archived = filter === "Archived";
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
      <div className={s.topline}>{full ? <h1>Messages</h1> : <h2>Messages</h2>}
        <NewConversation className={s.compose}><SquarePen size={18}/></NewConversation>
      </div>
      <SearchField label="Search chats or people" value={search} setValue={setSearch}/>
      <div className={s.tabs} role="group" aria-label="Filter conversations">
        {["All", "Unread", "Groups", "Archived"].map(item => <button key={item} aria-pressed={filter === item}
          onClick={() => setFilter(item)}>{item}</button>)}
      </div>
    </div>
    <div className={s.results}>
      {error && <p className={s.error} role="status">Can’t update messages. Reconnecting…</p>}
      {archived && !!chats.length && <h3><Archive size={14}/>Archived chats</h3>}
      {!archived && !!pinned.length && <h3><Pin size={13}/>Pinned</h3>}
      {pinned.map(c => <ChatRow key={c.id} chat={c}/>)}
      {!archived && !!rest.length && !!pinned.length && <h3>Recent</h3>}
      {rest.map(c => <ChatRow key={c.id} chat={c}/>)}
      {!!messageArchives.length && <h3><Archive size={14}/>Archived messages</h3>}
      {messageArchives.map(chat => {
        const name = chatName(chat, contacts, viewerId);
        return <button key={chat.id} className={s.item} aria-label={"View archived messages in " + name}
          aria-current={archiveId === chat.id ? "true" : undefined} onClick={() => open(chat.id, full, true)}>
          <Avatar contact={peer(chat, contacts, viewerId)} unavailable={!!chat.unavailableName}/>
          <span className={s.label}><strong>{name}</strong>
            <small>{chat.archivedCount} archived {chat.archivedCount === 1 ? "message" : "messages"}</small>
          </span>
        </button>;
      })}
      {!!available.length && <h3>{term ? "People" : "Start a chat"}</h3>}
      {available.map(person => <QuickStart key={person.id} contact={person}/>)}
      {!chats.length && !messageArchives.length && !available.length && !error && <p className={s.note}>{loading ? "Loading…" : term ? "No matches found." :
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
    <h2>{loading ? "Opening messages…" : missing ? "Conversation unavailable" : error ? "Reconnecting…" : "Your messages"}</h2>
    <p>{error || (missing ? "Choose another chat to continue." : !others.length && !loading ?
      "You can start chatting once another teammate registers with Castle." : "Select a conversation or start a new one with your team.")}</p>
    {missing && <button className={s.primary} onClick={() => open()}>Back to messages</button>}
    {!loading && !missing && !!others.length && <><NewConversation className={s.primary} label="Start a new conversation">
      <MessageCirclePlus size={17}/>New message
    </NewConversation>
    <div className={s.suggestions}>
      {others.slice(0, 4).map(p => <QuickStart key={p.id} contact={p} compact/>)}
    </div></>}
  </div>;
}
