"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowUp, ArrowUpRight, CalendarCheck2, MessageSquareText, Sparkles, Trash2, X } from "lucide-react";
import { askAssistant } from "@/lib/ai-client";
import { CastleError } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { useMessenger } from "../messenger/context";
import s from "./assistant.module.css";

type Turn = { id: string; prompt: string; answer: string };
const suggestions = [
  { prompt: "Summarize this week’s progress", Icon: MessageSquareText },
  { prompt: "Show overdue tasks", Icon: CalendarCheck2 },
];

export function Assistant() {
  const { localAuth } = useCastle();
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
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [waiting, setWaiting] = useState("");
  const [error, setError] = useState("");

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function clear() {
    request.current?.abort();
    request.current = null;
    setWaiting("");
    setDraft("");
    setError("");
    setTurns([]);
    input.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    function changePage() {
      const legacy = window.location.hash === "#castle/assistant";
      if (legacy) window.history.replaceState(window.history.state, "", "#castle/dashboard");
      setOpen(legacy);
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
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open, minimize]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, turns.length, waiting, error]);

  async function ask(value: string) {
    const prompt = value.trim();
    if (!localAuth || !prompt || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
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
      const turn = { id: crypto.randomUUID(), prompt, answer };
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

  return <div className={s.anchor} ref={anchor} onKeyDown={event => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }}>
    <button type="button" className={s.trigger} ref={trigger} aria-label="AI Assistant" title="AI Assistant"
      aria-haspopup="dialog" aria-controls={open ? id : undefined} aria-expanded={open} onClick={() => setOpen(!open)}>
      <Sparkles size={20} aria-hidden/>
    </button>
    {open && <div className={"ops-page " + s.panel} role="dialog" aria-label="AI Assistant" id={id}>
      <div className={s.heading}>
        <Sparkles size={19} aria-hidden/><h2>AI Assistant</h2>
        {(turns.length > 0 || waiting || error) && <button type="button" title="Clear conversation"
          aria-label="Clear conversation" onClick={clear}><Trash2 size={17} aria-hidden/></button>}
        <button type="button" ref={dismiss} title="Close" aria-label="Close assistant" onClick={close}><X size={19} aria-hidden/></button>
      </div>
      {localAuth ? <>
        <div className={s.body} ref={log}>
          {!turns.length && !waiting && !error && <>
            <div className={s.welcome}>
              <h3>How can I help?</h3>
              <p>Ask about a deadline, check progress or plan your next step.</p>
            </div>
            <div className="ops-suggestions">
              {suggestions.map(({ prompt, Icon }) => <button key={prompt} type="button" onClick={() => void ask(prompt)}>
                <Icon size={16} aria-hidden/><span>{prompt}</span><ArrowUpRight size={14} aria-hidden/>
              </button>)}
            </div>
          </>}
          <div role="log" aria-label="Conversation">
            {turns.map(turn => <div className="ops-turn" key={turn.id}>
              <p className="ops-user-message">{turn.prompt}</p>
              <div className="ops-answer">
                <span className="ops-kicker"><Sparkles size={12} aria-hidden/>Castle AI</span>
                <p>{turn.answer}</p>
              </div>
            </div>)}
            {waiting && <div className="ops-turn"><p className="ops-user-message">{waiting}</p>
              <span className={s.waiting} role="status">Thinking…</span></div>}
          </div>
          {error && <p className="ops-error" role="alert">{error}</p>}
        </div>
        <form className={s.footer} onSubmit={submit}>
          <div className="ops-composer">
            <textarea ref={input} rows={2} aria-label="Message to the assistant" placeholder="Ask about your workspace…"
              maxLength={2000} autoComplete="off" value={draft} readOnly={!!waiting} onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}/>
            <button type="submit" aria-label="Send message" disabled={!draft.trim() || !!waiting}><ArrowUp size={18}/></button>
          </div>
          <small>OpenAI receives your prompts and a summary of visible work. Leave out sensitive information.</small>
        </form>
      </> : <p role="status" className={s.body}>AI Assistant is available in a signed-in Castle workspace.</p>}
    </div>}
  </div>;
}
