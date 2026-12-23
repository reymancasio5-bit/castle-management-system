"use client";

import { useState, type ReactNode } from "react";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import type { Conversation } from "@/lib/messenger";
import { useCastle } from "../castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { chatName, chatRequest } from "./client";
import { useChat } from "./context";
import s from "./messenger.module.css";

type Remove = (everyone: boolean) => Promise<void>;

export function DeleteButton({ label, className, children, conversation, allowEveryone, remove }: {
  label: string; className: string; children: ReactNode; conversation?: string; allowEveryone?: boolean; remove: Remove;
}) {
  // Capture the action at open time. A new message received while confirming
  // chat deletion must be outside the range the user agreed to clear.
  const [action, setAction] = useState<Remove>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function confirm(everyone: boolean) {
    if (!action || pending) return;
    setPending(true);
    try {
      await action(everyone);
      setAction(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t complete deletion. Try again.");
    } finally { setPending(false); }
  }
  return <>
    <button type="button" aria-label={label} title={label} className={className} aria-haspopup="dialog"
      onClick={() => { setError(""); setAction(() => remove); }}>{children}</button>
    {action && <Dialog open onOpenChange={next => { if (!pending && !next) setAction(undefined); }}>
      <DialogContent className={s.confirm} aria-busy={pending}>
        <DialogTitle>{conversation ? "Delete chat?" : "Delete message?"}</DialogTitle>
        <DialogDescription>
          {conversation ? <>Remove your history with <strong>{conversation}</strong>, including archived messages and attachments.
            Others keep their copies. New messages will bring the chat back.</> :
            allowEveryone ? "Remove this message and its attachments from your own history or from everyone’s history." :
              "Remove this message and its attachments from your history. Others keep their copies."}
          {" "}This can’t be undone.
        </DialogDescription>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <footer>
          <button type="button" disabled={pending} onClick={() => setAction(undefined)}>Cancel</button>
          <button type="button" disabled={pending} onClick={() => void confirm(false)}>Delete For Me</button>
          {allowEveryone && <button type="button" disabled={pending} onClick={() => void confirm(true)}>Delete For Everyone</button>}
        </footer>
      </DialogContent>
    </Dialog>}
  </>;
}

export function ChatActions({ chat, compact = false }: { chat: Conversation; compact?: boolean }) {
  const { contacts, viewerId, activeId, open, refresh } = useChat();
  const { notify } = useCastle();
  const [pending, setPending] = useState(false);
  const name = chatName(chat, contacts, viewerId);
  const label = chat.archived ? "Unarchive chat" : "Archive chat";
  const suffix = compact ? " with " + name : "";
  const Icon = chat.archived ? ArchiveRestore : Archive;
  async function finish(message: string) {
    if (chat.id === activeId) open();
    await refresh();
    notify(message);
  }
  async function archive() {
    setPending(true);
    try {
      await chatRequest({ type: "preferences", conversationId: chat.id, archived: !chat.archived });
      await finish(chat.archived ? "Chat moved to All." : "Chat moved to Archived.");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Couldn’t update this chat.");
    } finally { setPending(false); }
  }
  const style = compact ? s.rowAction : s.preference;
  return <>
    <button type="button" className={style} aria-label={label + suffix} title={label} disabled={pending}
      onClick={() => void archive()}><Icon size={17}/>{!compact && label}</button>
    <DeleteButton label={"Delete chat" + suffix} conversation={name} className={style + " " + s.danger}
      remove={async () => {
        await chatRequest({ type: "deleteChat", conversationId: chat.id, through: chat.lastMessageId });
        await finish("Chat deleted for you.");
      }}><Trash2 size={17}/>{!compact && "Delete chat"}</DeleteButton>
  </>;
}
