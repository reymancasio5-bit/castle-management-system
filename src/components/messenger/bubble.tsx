"use client";

import { useState, type ReactNode } from "react";
import { Check, CheckCheck, CircleSlash, Pencil, Reply, Trash2 } from "lucide-react";
import type { ChatContact, ChatMessage } from "@/lib/messenger";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { MessageFiles } from "./attachments";
import { EmojiButton } from "./emoji";
import styles from "./bubble.module.css";

interface Props {
  message: ChatMessage; contacts: ChatContact[]; viewerId: string;
  own: boolean; grouped: boolean; groupChat: boolean; seenBy: string[];
  unavailableName?: string | null;
  onReply: () => void; onEdit: () => void;
  onDelete: () => Promise<void>; onReact: (emoji: string) => Promise<void>;
}

function messageText(body: string) {
  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of body.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const text = match[0].replace(/[.,;!?)\]]+$/g, "");
    if (!URL.canParse(text)) continue;
    const url = new URL(text);
    if (url.username || url.password) continue;
    parts.push(body.slice(start, match.index));
    parts.push(<a key={match.index} href={url.href} target="_blank" rel="noopener noreferrer">{text}</a>);
    start = match.index + text.length;
  }
  parts.push(body.slice(start));
  return parts;
}

function DeleteMessage({ onDelete }: Pick<Props, "onDelete">) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setPending(true);
    try {
      await onDelete();
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to delete this message.");
    } finally { setPending(false); }
  }
  return <>
    <button type="button" aria-label="Delete message" title="Delete message" className={styles.destructive}
      aria-haspopup="dialog" onClick={() => { setError(""); setOpen(true); }}><Trash2 size={15}/></button>
    {open && <Dialog open onOpenChange={next => { if (!pending) setOpen(next); }}>
      <DialogContent className={styles.confirm} aria-busy={pending}>
        <DialogTitle>Delete message?</DialogTitle>
        <DialogDescription>This removes the message and its attachments for everyone in this conversation. This cannot be undone.</DialogDescription>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" disabled={pending} onClick={() => void remove()}>{pending ? "Deleting…" : "Delete"}</button>
        </footer>
      </DialogContent>
    </Dialog>}
  </>;
}

export function Bubble({ message, own, grouped, groupChat, contacts, viewerId, seenBy, unavailableName, onReply, onEdit, onDelete, onReact }: Props) {
  const [reacting, setReacting] = useState(false);
  const [error, setError] = useState("");
  const { senderId, body, reply, deleted, files, reactions } = message;
  const sender = contacts.find(person => person.id === senderId);
  const name = (id: string) => id === viewerId ? "You" : contacts.find(person => person.id === id)?.name ?? unavailableName ?? "Unavailable member";
  const date = new Date(message.createdAt);
  const seen = seenBy.length > 0;
  const receipt = seen ? "Seen by " + seenBy.map(name).join(", ") : "Sent";
  async function react(glyph: string) {
    if (reacting) return;
    setReacting(true);
    setError("");
    try { await onReact(glyph); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update your reaction."); }
    finally { setReacting(false); }
  }
  return <article className={styles.message} aria-label={"Message from " + (sender?.name ?? name(senderId))}
    data-message-id={message.id} data-own={own} data-grouped={grouped}>
    <div className={styles.row}>
      {!own && <span aria-hidden="true" className={styles.avatar}
        style={{ background: grouped ? "transparent" : sender?.color }}>
        {!grouped && (sender?.initials ?? unavailableName?.slice(0, 1) ?? "–")}
      </span>}
      <div className={styles.content}>
        {!own && groupChat && !grouped && <strong className={styles.sender}>{name(senderId)}</strong>}
        {deleted ? <p className={styles.deleted}><CircleSlash size={13}/>Message deleted</p> : <>
          <div className={styles.bubble}>
            {reply && <blockquote className={styles.quote}>
              <strong>{name(reply.senderId)}</strong>
              <span>{reply.deleted ? "Message deleted" : reply.body || "Attachment"}</span>
            </blockquote>}
            {!!files.length && <MessageFiles files={files}/>}
            {body && <p dir="auto">{messageText(body)}</p>}
          </div>
          {!!reactions.length && <div className={styles.reactions} role="group" aria-label="Reactions">
            {reactions.map(({ emoji, memberIds }) => <button type="button" key={emoji} disabled={reacting || !!unavailableName}
              aria-label={emoji + " " + memberIds.length} title={memberIds.map(name).join(", ")}
              aria-pressed={memberIds.includes(viewerId)} onClick={() => void react(emoji)}>
              <span>{emoji}</span>{memberIds.length}
            </button>)}
          </div>}
        </>}
        <footer className={styles.meta}>
          {!deleted && message.editedAt && <span title={new Date(message.editedAt).toLocaleString()}>Edited</span>}
          <time dateTime={message.createdAt} title={date.toLocaleString()}>
            {date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
          </time>
          {own && !deleted && <span role="img" className={styles.receipt} title={receipt} aria-label={receipt}>
            {seen ? <><CheckCheck size={15}/>Seen{groupChat && " · " + seenBy.length}</> : <Check size={14}/>}
          </span>}
          {!deleted && !unavailableName && <div className={styles.actions}>
            <EmojiButton reaction onSelect={react} disabled={reacting}/>
            <button type="button" title="Reply" aria-label="Reply" onClick={onReply}><Reply size={16}/></button>
            {own && <>
              <button type="button" title="Edit message" aria-label="Edit message" onClick={onEdit}><Pencil size={15}/></button>
              <DeleteMessage onDelete={onDelete}/>
            </>}
          </div>}
        </footer>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </div>
    </div>
  </article>;
}
