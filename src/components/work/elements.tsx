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
  function dismiss() {
    const dialog = ref.current;
    if (!dialog || dialog.inert) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    dialog.inert = true;
    const exit = dialog.animate(compact ? [{ opacity: 0, scale: ".98" }] : [{ translate: "100% 0" }],
      { duration: 170, easing: "ease-in", fill: "forwards" });
    exit.onfinish = () => {
      if (dialog.isConnected) onClose();
    };
  }
  return <dialog ref={ref} aria-labelledby={headingId} className={"cw-dialog cw-ui" + (compact ? " cw-compact" : "")}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dismiss();
    }}>
    <header className="cw-panel-head"><div><span className="cw-eyebrow">{label}</span><h2 id={headingId}>{title}</h2></div><button className="cw-iconbtn" type="button" onClick={dismiss} aria-label={"Close " + label}><X size={18}/></button></header>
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
  const index = Number(person?.id.match(/^e([1-7])$/)?.[1]) - 1;
  const hair = ["#303044","#332932","#513531","#272739","#403238","#633b2e","#512e30"][index];
  const skin = ["#f5ba8f","#d48b64","#edac85","#f7c39e","#b97654","#ebaa77","#ffceab"][index];
  const shirt = ["#26426b","#286657","#465078","#754d84","#244763","#94483c","#29655d"][index];
  return <span className="cw-avatar" aria-hidden="true" style={{backgroundColor:person?.color ?? "#dbe7ea"}}>
    {hair ? <svg viewBox="0 0 64 64" width="100%" height="100%">
      {index === 6 && <rect x="13" y="9" width="38" height="46" rx="18" fill={hair}/>}
      <path d="M5 66Q6 47 32 46Q58 47 59 66" fill={shirt}/>
      <path d="M26 38h12v11q-6 10-12 0" fill={skin}/>
      {index === 0 && <path d="M23 47L26 45L32 52L38 45L41 47L37 56L32 52L27 56Z" fill="#ecf4ff"/>}
      <ellipse cx="32" cy="29" rx="15" ry="17" fill={skin}/>
      <path fill={hair} d={[
        "M17 30Q12 17 17 13Q21 6 33 7L43 5L41 10Q52 11 47 30L44 27L42 18Q33 22 21 19L20 27Z",
        "M16 31Q8 12 19 12Q22 4 47 9Q53 12 47 29L42 19Q28 23 21 20",
        "M16 28Q8 20 15 15Q13 8 24 9Q32 1 38 9Q52 6 50 23L47 30L42 19Q35 26 31 20Q24 25 21 20",
        "M17 28Q12 15 19 12L18 8L26 10L31 5L34 9L41 6L41 10Q53 12 47 28L44 24L42 18L35 20L29 18L21 20L20 25Z",
        "M16 30Q11 7 32 8Q52 7 48 30L43 18H21",
        "M16 28Q10 6 32 7L45 4L42 10Q54 10 47 28L42 17Q35 22 20 22",
        "M16 31Q10 7 32 7Q54 7 48 34Q41 29 31 16Q25 25 16 31",
      ][index]}/>
      {(index === 0 || index === 3) && <path d="M22 24Q25 22 29 24M35 24Q39 22 42 24" fill="none" stroke={hair} strokeWidth="1.8" strokeLinecap="round"/>}
      <g fill="#312738"><circle cx="26" cy="30" r="1.5"/><circle cx="38" cy="30" r="1.5"/></g>
      <path d="M28 37Q32 40 36 37" stroke="#883f3c" strokeWidth="1.6" fill="none" strokeLinecap="round"/>
      {[1,3,5].includes(index) && <g fill="none" stroke="#28314a" strokeWidth="1.5"><circle cx="25" cy="30" r="5"/><circle cx="39" cy="30" r="5"/><path d="M30 30h4"/></g>}
    </svg> : person?.initials ?? "?"}
  </span>;
}

export function TaskRows({ tasks }: { tasks: Task[] }) {
  const { workspace, openTask } = useCastle();
  if (!tasks.length) return <Empty title="No tasks to show"/>;
  return <div className="cw-task-rows">{tasks.map(task => <button key={task.id} type="button" className="cw-task-row" onClick={() => openTask(task.id)}>
    <span className="cw-task-text"><strong>{task.title}</strong><small>{workspace.projects.find(p => p.id === task.projectId)?.name}</small></span><span className="cw-row-meta"><Status value={task.status}/><span className={isOverdue(task) ? "cw-overdue" : ""}>{task.status === "Done" && task.completedAt ? "Completed " + formatDay(task.completedAt) : "Due " + formatDay(task.dueDate)}</span></span><ArrowUpRight size={16}/>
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
