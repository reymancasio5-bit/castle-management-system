"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowUpRight, Check, Circle, FileText, Search, X } from "lucide-react";
import type { Attachment, Employee, Task } from "@/lib/domain";
import { useCastle } from "@/components/castle-context";
import { formatDay, isOverdue } from "./work-logic";
import "./work.css";

export function Drawer({ title, label, onClose, children, compact = false }: { title: string; label: string; onClose: () => void; children: ReactNode; compact?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={ref} aria-labelledby={headingId} className={"cw-dialog cw-ui" + (compact ? " cw-compact" : "")} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === e.currentTarget) { const rect = e.currentTarget.getBoundingClientRect(); if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) onClose(); } }}>
    <header className="cw-panel-head"><div><span className="cw-eyebrow">{label}</span><h2 id={headingId}>{title}</h2></div><button className="cw-iconbtn" type="button" onClick={onClose} aria-label={"Close " + label}><X size={18}/></button></header>
    <div className="cw-panel-body">{children}</div>
  </dialog>;
}

export function PageHeading({ label, title, description, action }: { label: string; title: string; description: string; action?: ReactNode }) {
  return <header className="cw-page-head"><div><span className="cw-eyebrow">{label}</span><h1>{title}</h1><p>{description}</p></div>{action}</header>;
}

export function Status({ value }: { value: Task["status"] }) {
  return <span className="cw-status" data-status={value}>{value === "Done" ? <Check size={12}/> : <Circle size={7} fill="currentColor"/>}{value}</span>;
}

export function Avatar({ person }: { person: Employee | undefined }) {
  return <span className="cw-avatar" aria-hidden="true" style={{ backgroundColor: person?.color ?? "#dbe7ea" }}>{person?.initials ?? "?"}</span>;
}

export function TaskRows({ tasks }: { tasks: Task[] }) {
  const { workspace, openTask } = useCastle();
  if (!tasks.length) return <Empty title="No tasks to show"/>;
  return <div className="cw-task-rows">{tasks.map(task => <button key={task.id} type="button" className="cw-task-row" onClick={() => openTask(task.id)}>
    <span className="cw-task-text"><strong>{task.title}</strong><small>{workspace.projects.find(p => p.id === task.projectId)?.name}</small></span><span className="cw-row-meta"><Status value={task.status}/><span className={isOverdue(task) ? "cw-overdue" : ""}>{formatDay(task.dueDate)}</span></span><ArrowUpRight size={16}/>
  </button>)}</div>;
}

export function Empty({ title, message }: { title: string; message?: string }) {
  return <div className="cw-empty"><Search aria-hidden="true" size={22}/><strong>{title}</strong>{message && <p>{message}</p>}</div>;
}

export function AttachmentList({ files }: { files: Attachment[] }) {
  return <ul className="cw-files">{files.map(file => <li key={file.id}><FileText size={17}/><div><strong>{file.name}</strong><small>{file.size} · {formatDay(file.createdAt)}</small></div></li>)}</ul>;
}

export function FilterSelect({ label, value, onChange, options, all }: { label: string; value: string; onChange: (value: string) => void; options: readonly (string | { id: string; name: string })[]; all?: string }) {
  return <label className="cw-field"><span>{label}</span><select value={value} onChange={event => onChange(event.target.value)}>{all && <option value="">{all}</option>}{options.map(option => typeof option === "string" ? <option key={option}>{option}</option> : <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>;
}
