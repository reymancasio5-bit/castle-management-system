"use client";

import { useEffect, useState } from "react";
import { Maximize2, MessageCircle, Minimize2, Minus, X } from "lucide-react";
import { useChat, useMessenger } from "./context";
import { useCalls } from "./calls";
import { chatName } from "./client";
import { Directory, StartPanel } from "./directory";
import { Thread } from "./thread";
import s from "./messenger.module.css";

export function MessengerTrigger() {
  const chat = useMessenger();
  const { indicator } = useCalls();
  if (!chat) return indicator;
  const open = chat.dock !== null && !chat.minimized;
  const unread = chat.unread ? chat.unread + (chat.unread === 1 ? " unread message" : " unread messages") : undefined;
  return <>{indicator}<button title="Quick Messages" className={s.trigger} aria-label="Quick messages" aria-expanded={open}
    aria-controls={chat.dock !== null ? "quick-messages" : undefined} aria-describedby={unread ? "message-count" : undefined}
    onClick={() => chat.dock === null ? chat.open() : chat.minimize(open)}>
    <MessageCircle size={20}/>
    {unread && <><i aria-hidden="true">{chat.unread > 99 ? "99+" : chat.unread}</i>
      <span id="message-count" className="sr-only">{unread}</span></>}
  </button></>;
}

export function MessengerDock() {
  const { dock, contacts, viewerId, conversations, close, active, minimized, minimize, archiveId } = useChat();
  const [expanded, setExpanded] = useState(false);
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
  const wide = expanded && !minimized;
  const sizeLabel = wide ? "Restore compact messages" : "Expand messages";
  return <aside id="quick-messages" className={s.dock} aria-label="Quick messages" data-minimized={minimized} data-expanded={wide}>
    <div className={s.dockBar}>
      <button aria-label={minimized ? "Restore messages" : "Minimize messages"} onClick={() => minimize(!minimized)}>
        <MessageCircle size={16}/><strong>{minimized ? name : "Castle Messenger"}</strong>
        {!!chat?.unread && <span className="chat-counter">{chat.unread}</span>}
      </button>
      {!minimized && <button title="Minimize" aria-label="Minimize chat" onClick={() => minimize(true)}><Minus size={16}/></button>}
      <button title={sizeLabel} aria-label={sizeLabel} onClick={() => { minimize(false); setExpanded(!wide); }}>
        {wide ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}
      </button>
      <button title="Close" aria-label="Close quick messages" onClick={() => { setExpanded(false); close(); }}><X size={17}/></button>
    </div>
    {!minimized && <div className={s.content} data-selected={!!active}>
      {(expanded || !active) && <Directory/>}
      {active ? <Thread key={active.id + archiveId} chat={active}/> : expanded && <StartPanel/>}
    </div>}
  </aside>;
}
