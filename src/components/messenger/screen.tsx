"use client";

import { useEffect } from "react";
import { Maximize2, MessageCircle, Minus, X } from "lucide-react";
import { useChat, useMessenger } from "./context";
import { useCalls } from "./calls";
import { chatName } from "./client";
import { Directory, StartPanel } from "./directory";
import { Thread } from "./thread";
import s from "./messenger.module.css";

export function MessengerTrigger() {
  const chat = useMessenger();
  const { indicator } = useCalls();
  if (!chat || chat.full) return indicator;
  const open = chat.dock !== null && !chat.minimized;
  return <>{indicator}<button title="Quick Messages" className={s.trigger} aria-label="Quick messages" aria-expanded={open}
    onClick={() => { if (open) chat.minimize(true); else chat.open(chat.dock ?? "", false, chat.dock === chat.archiveId); }}>
    <MessageCircle size={20}/>
    {!!chat.unread && <i aria-label={chat.unread + " unread messages"}/>}
  </button></>;
}

export function MessagesScreen() {
  const { active, activeId, archiveId } = useChat();
  return <div className={s.screen} data-selected={!!activeId}>
    <Directory/>
    {active ? <Thread key={active.id + archiveId} chat={active}/> : <StartPanel/>}
  </div>;
}

export function MessengerDock() {
  const { dock, contacts, viewerId, conversations, close, active, open, minimized, minimize, archiveId } = useChat();
  const chat = conversations.find(c => c.id === dock);
  const name = chat ? chatName(chat, contacts, viewerId) : "Messages";
  useEffect(() => {
    function closeDock(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"],dialog[open]')) minimize(true);
    }
    if (dock !== null && !minimized) document.addEventListener("keydown", closeDock);
    return () => document.removeEventListener("keydown", closeDock);
  }, [dock, minimized, minimize]);
  if (dock === null) return null;
  return <aside className={s.dock} aria-label="Quick messages" data-minimized={minimized}>
    <div className={s.dockBar}>
      <button aria-label={minimized ? "Restore messages" : "Minimize messages"} onClick={() => minimize(!minimized)}>
        <MessageCircle size={16}/><strong>{minimized ? name : "Castle Messenger"}</strong>
        {!!chat?.unread && <span className="chat-counter">{chat.unread}</span>}
      </button>
      {!minimized && <button title="Minimize" aria-label="Minimize chat" onClick={() => minimize(true)}><Minus size={16}/></button>}
      <button title="Open In Messages" aria-label="Open in Messages" onClick={() => open(dock, true, archiveId === dock)}><Maximize2 size={15}/></button>
      <button title="Close" aria-label="Close quick messages" onClick={close}><X size={17}/></button>
    </div>
    {!minimized && (active ? <Thread key={active.id + archiveId} chat={active}/> : <Directory/>)}
  </aside>;
}
