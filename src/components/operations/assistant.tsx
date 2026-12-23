"use client";

import { hasPage } from "@/lib/page-access";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, ArrowUpRight, CalendarCheck2, Check, ListChecks, MessageSquareText, Sparkles, UserRound } from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { prettyDate, prompts, visibleWork } from "./metrics";
import { PageHeading, TaskLink } from "./presentation";
import { simulateReply, workspaceReply, type Answer } from "./assistant-logic";

type Turn = { id: string; prompt: string; answer: Answer; status?: "cancelled" | "applied" };
const promptIcons = [MessageSquareText, CalendarCheck2, ListChecks];

function Chat() {
  const {workspace, employee, role, mode, localAuth, mutate} = useCastle();
  const { tasks } = visibleWork(workspace, employee, role);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [applying, setApplying] = useState<string | null>(null);
  const pending = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const available = localAuth || mode === "demo";
  const suggestions = localAuth || !hasPage(employee,"work") ? prompts.slice(0,2) : prompts;
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns.length]);
  function ask(prompt: string) {
    const trimmed = prompt.trim();
    if (!available || !trimmed.length) return;
    const answer = localAuth ? workspaceReply(trimmed,tasks) : simulateReply(trimmed,workspace,employee,role);
    const turn = {id:crypto.randomUUID(), prompt:trimmed, answer};
    setTurns(previous => [...previous,turn]);
    setDraft("");
  }
  function submit(event: FormEvent) {event.preventDefault();ask(draft);}
  async function confirm(turn: Turn) {
    const proposal = turn.answer.proposal;
    if (!proposal || turn.status || pending.current || mode !== "demo") return;
    pending.current = true;
    setApplying(turn.id);
    try {
      await mutate({type:"createTask",input:proposal.input,subtasks:proposal.subtasks}, "Supplier review created.");
      setTurns(previous => previous.map(item => item.id === turn.id ? {...item, status:"applied"} : item));
    } catch { /* The workspace displays the mutation error. */ }
    finally {pending.current = false;setApplying(null);}
  }
  return <div className="ops-page"><PageHeading label={localAuth ? "Assistant" : "AI Assistant"} title="Workspace assistant">{localAuth ? "Check this week’s progress and find overdue tasks." : "Explore project activity and prepare assignments for review."}</PageHeading>
    {available ? <section className="ops-card ops-chat"><div className="ops-chat-head"><span className="ops-icon-tile"><Sparkles size={21}/></span><div><h2>Castle assistant</h2><small>{localAuth ? "Calculated from your visible tasks" : "Simulated demo responses"}</small></div></div>
      {turns.length ? <div className="ops-chat-log" ref={log} role="log" aria-label="Conversation">{turns.map(turn => <div className="ops-turn" key={turn.id}>
        <p className="ops-user-message">{turn.prompt}</p><div className="ops-answer"><span className="ops-kicker"><Sparkles size={12}/> {localAuth ? "Task summary" : "Simulated response"}</span><p>{turn.answer.text}</p>
        {turn.answer.taskIds?.map(id => {const task=tasks.find(item=>item.id === id);return task ? <TaskLink key={id} task={task}/> : null;})}
        {turn.answer.proposal && <div className="ops-proposal"><span className="ops-kicker">Proposed task</span><h3>{turn.answer.proposal.input.title}</h3>
          <p>{turn.answer.proposal.projectName}</p><div className="ops-proposal-meta"><span><UserRound size={14}/>{turn.answer.proposal.assigneeName}</span><span><CalendarCheck2 size={14}/>Due {prettyDate(turn.answer.proposal.input.dueDate)}</span></div>
          <ul>{turn.answer.proposal.subtasks.map(item => <li key={item}>{item}</li>)}</ul>
          {turn.status ? <strong className="ops-proposal-status">{turn.status === "applied" ? <><Check size={15}/> {turn.answer.proposal.input.projectId === null ? "Task assigned" : "Task added to the project"}</> : "Assignment cancelled"}</strong> : <div className="ops-actions"><button className="ops-btn ops-primary" disabled={Boolean(applying)} onClick={() => void confirm(turn)}>{applying === turn.id ? "Creating…" : "Confirm assignment"}</button><button className="ops-btn" disabled={Boolean(applying)} onClick={() => setTurns(previous => previous.map(item => item.id === turn.id ? {...item,status:"cancelled"} : item))}>Cancel</button></div>}
        </div>}</div></div>)}</div> : <div className="ops-chat-welcome"><Sparkles size={30} strokeWidth={1.5}/><h3>What would you like to work on?</h3></div>}
      <div className="ops-suggestions">{suggestions.map((prompt,i) => {const Icon=promptIcons[i];return <button key={prompt} onClick={() => ask(prompt)}><Icon size={15}/><span>{prompt}</span><ArrowUpRight size={13}/></button>;})}</div>
      <form className="ops-composer" onSubmit={submit}><input aria-label="Message to the assistant" placeholder="Ask about your workspace…" value={draft} maxLength={2000} onChange={event=>setDraft(event.target.value)} /><button aria-label="Send message" disabled={!draft.trim()}><ArrowUp size={18}/></button></form>
    </section> : <section className="ops-card"><h2>Assistant setup required</h2><p>The live assistant requires a configured server-side provider.</p></section>}
  </div>;
}

export function AssistantScreen() {
  const { employee, role } = useCastle();
  return <Chat key={employee.id + role + (employee.accessRevision ?? 0)}/>;
}
