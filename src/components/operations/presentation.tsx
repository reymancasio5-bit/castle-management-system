"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowUpRight, Inbox } from "lucide-react";
import type { Task } from "@/lib/domain";
import { useCastle } from "@/components/castle-context";
import { noProjectLabel } from "../work/work-logic";
import { prettyDate } from "./metrics";

export function PageHeading({ label, title, children, action }: { label: string; title: string; children: ReactNode; action?: ReactNode }) {
  return <header className="ops-heading"><div><span className="ops-eyebrow">{label}</span>
    <h1>{title}</h1><p>{children}</p></div>{action}</header>;
}

export function SectionTitle({ icon: Icon, title, detail }: { icon?: LucideIcon; title: string; detail?: string }) {
  return <div className="ops-section-title"><div>{Icon && <Icon size={18} aria-hidden />}<h2>{title}</h2></div>{detail && <p>{detail}</p>}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="ops-empty"><Inbox size={23} aria-hidden /><p>{children}</p></div>;
}

export function StandaloneProgress({ count, done }: { count: number; done: number }) {
  return <div className="ops-progress-row">
    <span><strong>{noProjectLabel}</strong><small>{done} / {count} complete</small></span>
    <progress value={done} max={count} aria-label="Standalone task completion"/>
  </div>;
}

export function TaskLink({ task }: { task: Task }) {
  const { workspace, openTask } = useCastle();
  return <button type="button" className="ops-task-link" onClick={() => openTask(task.id)}>
    <span><strong>{task.title}</strong><small>{workspace.projects.find(p => p.id === task.projectId)?.name ?? noProjectLabel} · Due {prettyDate(task.dueDate)}</small></span>
    <ArrowUpRight size={16} aria-hidden /></button>;
}
