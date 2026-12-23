"use client";

import { useState, type ReactNode } from "react";
import { Archive, ArchiveRestore, Check, CheckCheck, CircleSlash, Pencil, Reply, Trash2 } from "lucide-react";
import type { ChatContact, ChatMessage } from "@/lib/messenger";
import { DeleteButton } from "./manage";
import { MessageFiles } from "./attachments";
import { EmojiButton } from "./emoji";
import styles from "./bubble.module.css";

interface Props {
  message: ChatMessage; contacts: ChatContact[]; viewerId: string;
  own: boolean; grouped: boolean; groupChat: boolean; seenBy: string[];
  unavailableName?: string | null;
  onReply: () => void; onEdit: () => void;
  archived: boolean; onArchive: () => Promise<void>;
  onDelete: (everyone: boolean) => Promise<void>; onReact: (emoji: string) => Promise<void>;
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

export function Bubble({ message, own, grouped, groupChat, contacts, viewerId, seenBy, unavailableName, onReply, onEdit,
  archived, onArchive, onDelete, onReact }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const archiveLabel = archived ? "Restore message" : "Archive message";
  const ArchiveIcon = archived ? ArchiveRestore : Archive;
  const { senderId, body, reply, deleted, files, reactions } = message;
  const sender = contacts.find(person => person.id === senderId);
  const name = (id: string) => id === viewerId ? "You" : contacts.find(person => person.id === id)?.name ?? unavailableName ?? "Unavailable member";
  const date = new Date(message.createdAt);
  const seen = seenBy.length > 0;
  const receipt = seen ? "Seen by " + seenBy.map(name).join(", ") : "Sent";
  async function update(action: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update this message."); }
    finally { setPending(false); }
  }
  const react = (glyph: string) => update(() => onReact(glyph));
  return <article className={styles.message} aria-label={"Message from " + (sender?.name ?? name(senderId))}
    data-message-id={message.id} data-own={own} data-grouped={grouped}>
    <div className={styles.row}>
      {!own && <span aria-hidden="true" className={styles.avatar}
        style={{ background: grouped ? "transparent" : sender?.color }}>
        {!grouped && (sender?.initials ?? unavailableName?.slice(0, 1) ?? "–")}
      </span>}
      <div className={styles.content}>
        {!own && groupChat && !grouped && <strong className={styles.sender}>{name(senderId)}</strong>}
        {deleted ? <p className={styles.deleted}><CircleSlash size={13}/>Message Deleted</p> : <>
          <div className={styles.bubble}>
            {reply && <blockquote className={styles.quote}>
              <strong>{name(reply.senderId)}</strong>
              <span>{reply.deleted ? "Message Deleted" : reply.body || "Attachment"}</span>
            </blockquote>}
            {!!files.length && <MessageFiles files={files}/>}
            {body && <p dir="auto">{messageText(body)}</p>}
          </div>
          {!!reactions.length && <div className={styles.reactions} role="group" aria-label="Reactions">
            {reactions.map(({ emoji, memberIds }) => <button type="button" key={emoji} disabled={pending || archived || !!unavailableName}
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
          <div className={styles.actions}>
            {!deleted && !archived && !unavailableName && <>
              <EmojiButton reaction onSelect={react} disabled={pending}/>
              <button type="button" title="Reply" aria-label="Reply" onClick={onReply}><Reply size={16}/></button>
              {own && <button type="button" title="Edit Message" aria-label="Edit message" onClick={onEdit}><Pencil size={15}/></button>}
            </>}
            {!deleted && <button type="button" aria-label={archiveLabel} title={archiveLabel} disabled={pending}
              onClick={() => void update(onArchive)}><ArchiveIcon size={15}/></button>}
            <DeleteButton label="Delete Message" allowEveryone={own && !deleted && !unavailableName}
              className={styles.destructive} remove={onDelete}><Trash2 size={15}/></DeleteButton>
          </div>
        </footer>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </div>
    </div>
  </article>;
}
