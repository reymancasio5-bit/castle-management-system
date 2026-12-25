"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight, ArrowUp, ArrowUpRight, CalendarClock, Check, Copy, History, ListChecks,
  Maximize2, Menu, MessageSquareText, Minimize2, Plus, ShieldCheck, Square, Trash2, X,
} from "lucide-react";
import { askAssistant } from "@/lib/ai-client";
import { CastleError } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { useMessenger } from "../messenger/context";
import { CastleAgent } from "./castle-agent";
import s from "./assistant.module.css";

type Turn = { id: string; prompt: string; answer: string; time: string };
type SavedChat = { turns: Turn[]; draft: string };
const privacyNotice = "OpenAI receives your question, recent messages and a summary of visible work. Leave out sensitive details.";
const suggestions = [
  { prompt: "What should I focus on today?", Icon: ListChecks },
  { prompt: "Show overdue tasks", Icon: CalendarClock },
  { prompt: "Summarize this week’s progress", Icon: MessageSquareText },
];

function Suggestions({ select, compact = false }: { select: (prompt: string) => void; compact?: boolean }) {
  return <div className={s.suggestions} data-compact={compact}>
    {suggestions.map(({ prompt, Icon }) => <button type="button" key={prompt} onClick={() => select(prompt)}>
      {compact ? <ArrowRight size={16}/> : <Icon size={17}/>}
      <span>{prompt}</span>{!compact && <ArrowUpRight size={15}/>}
    </button>)}
  </div>;
}

function Reply({ turn }: { turn: Turn }) {
  const { notify } = useCastle();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timeout);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(turn.answer);
      setCopied(true);
    } catch { notify("Couldn’t copy the reply. Select the text to copy it."); }
  }
  return <div className={s.turn}>
    <p className={s.question}>{turn.prompt}</p>
    <p className={s.answer}>{turn.answer}</p>
    <div className={s.responseTools}>
      <button type="button" className={s.icon} aria-label={copied ? "Copied" : "Copy reply"}
        title={copied ? "Copied" : "Copy reply"} onClick={copy}>{copied ? <Check size={15}/> : <Copy size={15}/>}</button>
      {copied ? "Copied" : turn.time}
    </div>
  </div>;
}

export function Assistant() {
  const { localAuth, employee } = useCastle();
  const chat = useMessenger();
  const minimize = chat && !chat.full && chat.dock !== null ? chat.minimize : undefined;
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [menu, setMenu] = useState<"history" | "ideas" | null>(null);
  const [showInfo, setShowInfo] = useState(true);
  const [hideBar, setHideBar] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [recent, setRecent] = useState<SavedChat[]>([]);
  const [draft, setDraft] = useState("");
  const [waiting, setWaiting] = useState("");
  const [waitStatus, setWaitStatus] = useState("Thinking");
  const [error, setError] = useState("");
  const started = !!(turns.length || waiting || error);

  function close() {
    setOpen(false);
    setMenu(null);
    setExpanded(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function stop() {
    request.current?.abort();
    request.current = null;
    setWaiting("");
    setDraft(waiting);
    input.current?.focus({ preventScroll: true });
  }
  function clear() {
    stop();
    setDraft("");
    setError("");
    setTurns([]);
    setMenu(null);
  }
  // History is private to this mounted workspace and is never written to browser storage.
  function switchChat(selected?: SavedChat) {
    if (request.current) return;
    const others = recent.filter(item => item !== selected);
    if (turns.length || draft.trim()) others.unshift({ turns, draft });
    setRecent(others.slice(0, 10));
    setTurns(selected?.turns ?? []);
    setDraft(selected?.draft ?? "");
    setMenu(null);
    setError("");
    input.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    function changePage() {
      const legacy = window.location.hash === "#castle/assistant";
      if (legacy) window.history.replaceState(window.history.state, "", "#castle/dashboard");
      setOpen(legacy);
      setMenu(null);
      setExpanded(false);
    }
    if (window.location.hash === "#castle/assistant") changePage();
    window.addEventListener("hashchange", changePage);
    return () => {
      window.removeEventListener("hashchange", changePage);
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    minimize?.(true);
    (input.current ?? dismiss.current)?.focus({ preventScroll: true });
    function outside(event: Event) {
      if (!(event.target instanceof Element) || anchor.current?.contains(event.target)) return;
      setMenu(null);
      // On wide layouts the assistant has its own column beside the workspace.
      const main = event.target.closest("#main-content");
      const panel = document.getElementById(id);
      if (main && panel && main.getBoundingClientRect().right <= panel.getBoundingClientRect().left) return;
      setOpen(false);
      setExpanded(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open, minimize, id]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = started ? log.current.scrollHeight : 0;
  }, [open, expanded, turns, waiting, error, started]);
  useEffect(() => {
    if (!waiting) return;
    // The chat API returns a single reply. Keep the wait cues running even if the panel closes.
    const contemplating = setTimeout(() => setWaitStatus("Contemplating"), 4000);
    const takingLonger = setTimeout(() => setWaitStatus("Still working on your reply"), 12000);
    return () => {
      clearTimeout(contemplating);
      clearTimeout(takingLonger);
    };
  }, [waiting]);

  async function ask(value: string) {
    const prompt = value.trim();
    if (!localAuth || !prompt || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setOpen(true);
    setMenu(null);
    setError("");
    setWaitStatus("Thinking");
    setWaiting(prompt);
    setDraft("");
    input.current?.focus({ preventScroll: true });
    try {
      const history = turns.slice(-3).flatMap(turn => [
        { role: "user" as const, text: turn.prompt },
        { role: "assistant" as const, text: turn.answer },
      ]);
      const answer = await askAssistant(prompt, history, controller.signal);
      if (controller.signal.aborted) return;
      const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const turn = { id: crypto.randomUUID(), prompt, answer, time };
      setTurns(previous => [...previous, turn]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setDraft(prompt);
      setError(err instanceof CastleError ? err.message : "The assistant is unavailable. Please try again.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setWaiting("");
      }
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(draft);
  }
  function choose(prompt: string) {
    setDraft(prompt);
    setMenu(null);
    setOpen(true);
    input.current?.focus({ preventScroll: true });
  }

  return <div className={s.anchor} ref={anchor} onKeyDown={event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (menu) {
      setMenu(null);
      input.current?.focus();
    } else close();
  }} onPointerDown={event => {
    if (event.target instanceof Element && !event.target.closest("[data-agent-menu]")) setMenu(null);
  }}>
    <button type="button" className={s.trigger} ref={trigger} aria-label="AI Assistant" title="Castle AI"
      aria-haspopup="dialog" aria-controls={open ? id : undefined} aria-expanded={open} onClick={() => open ? close() : setOpen(true)}>
      <CastleAgent size={31}/>
    </button>
    {!open && localAuth && !hideBar && !minimize && <form className={s.quick} onSubmit={submit}>
      <CastleAgent size={30}/>
      <input aria-label="Ask Castle AI" placeholder={waiting ? waitStatus : "Ask Castle AI…"} value={draft} maxLength={2000}
        autoComplete="off" readOnly={!!waiting} onChange={event => setDraft(event.target.value)}/>
      {!waiting && <div className={s.quickIdeas}>
        {!draft.trim() && <Suggestions compact select={choose}/>}
        <p>{privacyNotice}</p>
      </div>}
      <button type="submit" className={s.send} aria-label="Send to Castle AI" disabled={!draft.trim() || !!waiting}><ArrowUp size={18}/></button>
      <button type="button" className={s.icon} title="Open assistant panel" aria-label="Open assistant panel" onClick={() => setOpen(true)}><Maximize2 size={16}/></button>
      <button type="button" className={s.icon} title="Hide quick prompt" aria-label="Hide quick prompt" onClick={() => {setHideBar(true);trigger.current?.focus();}}><X size={16}/></button>
    </form>}
    {open && <div className={s.panel} role="dialog" aria-label="AI Assistant" id={id} data-expanded={expanded}>
      <div className={s.heading}>
        {localAuth && <div className={s.tools} data-agent-menu>
          <button type="button" className={s.icon} title="Chat history" aria-label="Chat history" aria-expanded={menu === "history"}
            onClick={() => setMenu(menu === "history" ? null : "history")}><Menu size={17}/></button>
          {started && <button type="button" className={s.icon} disabled={!!waiting} title="Start new chat" aria-label="Start new chat"
            onClick={() => switchChat()}><Plus size={18}/></button>}
        </div>}
        {started && <div className={s.identity}><CastleAgent size={42}/><span>Castle AI</span></div>}
        <div className={s.tools}>
          {started && <button type="button" className={s.icon} title="Clear conversation"
            aria-label="Clear conversation" onClick={clear}><Trash2 size={16}/></button>}
          <button type="button" className={s.icon + " " + s.expand} title={expanded ? "Restore assistant" : "Expand assistant"}
            aria-label={expanded ? "Restore assistant" : "Expand assistant"} onClick={() => setExpanded(!expanded)}>
            {expanded ? <Minimize2 size={17}/> : <Maximize2 size={17}/>}
          </button>
          <button type="button" className={s.icon} ref={dismiss} title="Close" aria-label="Close assistant" onClick={close}><X size={18}/></button>
        </div>
      </div>
      {menu === "history" && <div className={s.history} data-agent-menu>
        <h3><History size={16}/>Recent chats</h3>
        <button type="button" disabled={!!waiting} onClick={() => switchChat()}><Plus size={17}/>Start new chat</button>
        {recent.map((saved, index) => <div className={s.saved} key={saved.turns[0]?.id ?? index}>
          <button type="button" disabled={!!waiting} onClick={() => switchChat(saved)}>
            <MessageSquareText size={16}/><span>{saved.turns[0]?.prompt ?? saved.draft}</span>
          </button>
          <button type="button" className={s.icon} aria-label="Delete saved chat" title="Delete saved chat"
            onClick={() => setRecent(recent.filter(item => item !== saved))}><Trash2 size={15}/></button>
        </div>)}
        <p>Recent chats are kept in this tab until you reload or sign out.</p>
      </div>}
      <div className={s.body} ref={log}>
        <div className={s.column}>
          {localAuth && showInfo && <div className={s.notice}>
            <ShieldCheck size={17}/><p>{privacyNotice}</p>
            <button type="button" className={s.icon} aria-label="Dismiss privacy notice" onClick={() => setShowInfo(false)}><X size={15}/></button>
          </div>}
          {!started && <div className={s.welcome}>
            <div className={s.mascot}><CastleAgent size={104} smiling/></div>
            <h2>Hi, {employee.name.trim().split(/\s+/)[0]}!<br/>How can I help?</h2>
            {localAuth ? <Suggestions select={prompt => void ask(prompt)}/>
              : <p role="status">AI Assistant is available in a signed-in Castle workspace.</p>}
          </div>}
          {localAuth && <div role="log" aria-label="Conversation">
            {turns.map(turn => <Reply key={turn.id} turn={turn}/>)}
            {waiting && <div className={s.turn}><p className={s.question}>{waiting}</p>
              <span className={s.waiting} role="status" aria-atomic="true">{waitStatus}</span></div>}
          </div>}
          {error && <p className={s.error} role="alert">{error}</p>}
        </div>
      </div>
      {localAuth && <form className={s.footer} onSubmit={submit}>
        {menu === "ideas" && <div className={s.ideas} data-agent-menu><Suggestions compact select={choose}/></div>}
        <div className={s.composer}>
          <textarea ref={input} rows={2} aria-label="Message to the assistant" placeholder={turns.length ? "Continue the conversation…" : "Ask about your workspace…"}
            maxLength={2000} autoComplete="off" value={draft} readOnly={!!waiting} onChange={event => setDraft(event.target.value)}
            onFocus={() => setMenu(null)} onKeyDown={event => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}/>
          <div className={s.actions}>
            <button type="button" className={s.icon} disabled={!!waiting} title="Prompt ideas" aria-label="Prompt ideas" data-agent-menu
              aria-expanded={menu === "ideas"} onClick={() => setMenu(menu === "ideas" ? null : "ideas")}><Plus size={18}/></button>
            <button type="button" className={s.icon} title="Privacy notice" aria-label="Privacy notice" aria-pressed={showInfo}
              onClick={() => {setShowInfo(!showInfo); if (!showInfo) log.current?.scrollTo(0, 0);}}><ShieldCheck size={17}/></button>
            {draft.length >= 1800 && <span>{draft.length}/2000</span>}
            {waiting ? <button key="stop" type="button" aria-label="Stop response" title="Stop response" className={s.send} onClick={stop}><Square size={13} fill="currentColor"/></button>
              : <button key="send" type="submit" className={s.send} aria-label="Send message" disabled={!draft.trim()}><ArrowUp size={18}/></button>}
          </div>
        </div>
        <small>Castle AI can make mistakes. Double-check important details.</small>
      </form>}
    </div>}
  </div>;
}
