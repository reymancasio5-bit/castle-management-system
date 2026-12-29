"use client";

import { pageRole } from "@/lib/page-access";

import { useState } from "react";
import { Ban, Check, CheckCheck, Edit3, FileText, ListChecks, Play, RotateCcw, Send, X } from "lucide-react";
import { useCastle } from "../castle-context";
import { AttachmentField, SavedAttachments, useAttachments } from "../attachment-field";
import type { Task } from "@/lib/domain";
import { standaloneTaskAccess } from "@/lib/task-access";
import { Avatar } from "./elements";
import { useWorkMutation } from "./mutations";
import { canReview, canSubmit, formatDay, isOverdue, noProjectLabel } from "./work-logic";
import s from "./updates.module.css";

export type TaskSection = "Task details" | "Submissions";

function useTaskAccess(task: Task) {
  const { workspace, employee } = useCastle();
  const role = pageRole(employee, "work");
  const project = workspace.projects.find(p => p.id === task.projectId);
  const manages = role !== "Employee" && (task.projectId === null
    ? standaloneTaskAccess(task, role, employee.id)
    : role === "Administrator" || project?.ownerId === employee.id || project?.memberIds.includes(employee.id));
  return {
    project,
    manages,
    editable: manages || task.assigneeId === employee.id,
    reviewing: manages && canReview(role, task.status),
  };
}

export function TaskActions({task, onSection, onEdit, onMove, pending}: {
  task: Task;
  onSection: (section: TaskSection) => void;
  onEdit: () => void;
  onMove: (status: "In Progress" | "Blocked" | "To Do") => void;
  pending: boolean;
}) {
  const { editable, manages, reviewing } = useTaskAccess(task);
  return <>
    <button onClick={()=>onSection("Task details")}><ListChecks/>Task Details</button>
    <button onClick={()=>onSection("Submissions")}><CheckCheck/>Submissions</button>
    {editable && <>
      <button disabled={pending} onClick={onEdit}><Edit3/>Edit Task</button>
      {(task.status==="To Do" || task.status==="Blocked") &&
        <button disabled={pending} onClick={()=>onMove("In Progress")}>
          <Play/>{task.status==="Blocked" ? "Resume Work" : "Start Work"}
        </button>}
      {task.status==="In Progress" && <button disabled={pending} onClick={()=>onSection("Submissions")}><Send/>Submit For Review</button>}
      {reviewing && <button disabled={pending} onClick={()=>onSection("Submissions")}><Check/>Review Work</button>}
      {(task.status==="To Do" || task.status==="In Progress") &&
        <button disabled={pending} onClick={()=>onMove("Blocked")}><Ban/>Mark Blocked</button>}
      {task.status==="Done" && manages &&
        <button disabled={pending} onClick={()=>onMove("To Do")}><RotateCcw/>Reopen Task</button>}
    </>}
  </>;
}

export function TaskInfo({task, section, onClose}: {
  task: Task; section?: TaskSection; onClose: () => void;
}) {
  const { workspace, employee } = useCastle();
  const role = pageRole(employee, "work");
  const { project, editable, reviewing } = useTaskAccess(task);
  const { run, pending, error } = useWorkMutation();
  const draft = useAttachments();
  const [note, setNote] = useState("");
  const [attachment, setAttachment] = useState("");
  const [feedback, setFeedback] = useState("");
  if (!section) return null;
  const owner = workspace.employees.find(p=>p.id===task.assigneeId);
  const taskId = task.id;

  async function review(decision:"changes"|"approve") {
    if (await run({type:"reviewTask",taskId,decision,feedback:feedback.trim()},
      decision==="approve" ? "Submission approved" : "Changes requested")) setFeedback("");
  }

  return <section aria-label={section} className={s.taskInfo}>
    <div className="cw-between">
      <h3>{section}</h3>
      <button aria-label={"Close "+section} className={s.icon} onClick={onClose}><X/></button>
    </div>
    {section==="Task details" ? <>
      <dl className="cw-facts">
        <div><dt>Project</dt><dd>{project?.name ?? noProjectLabel}</dd></div>
        <div><dt>Assignee</dt><dd className="cw-person"><Avatar person={owner}/>{owner?.name}</dd></div>
        <div><dt>Due Date</dt><dd className={isOverdue(task) ? "cw-overdue" : ""}>{formatDay(task.dueDate)}</dd></div>
        <div><dt>Priority</dt><dd>{task.priority}</dd></div>
        <div><dt>Estimated Effort</dt><dd>{task.effort} hours</dd></div>
      </dl>
      <section className="cw-section"><h3>Description</h3><p className="cw-copy">{task.description || "No description added."}</p></section>
      {!!task.itemAttachments?.length && <section className="cw-section">
        <h3>Attachments</h3>
        <SavedAttachments files={task.itemAttachments}/>
      </section>}
      <section className="cw-section">
        <h3>Subtasks <span className="cw-counter">{task.subtasks.filter(item=>item.done).length}/{task.subtasks.length}</span></h3>
        {task.subtasks.length ? <div className="cw-checklist">{task.subtasks.map(item=>
          <label key={item.id}><input type="checkbox" checked={item.done} disabled={!editable || pending}
            onChange={()=>void run({type:"toggleSubtask",taskId,subtaskId:item.id},"Subtask updated")}/>
            <span>{item.title}</span></label>)}</div> : <p className="cw-muted">No subtasks added.</p>}
      </section>
    </> : <>
      {task.submissions.map(item=><article key={item.id} className="cw-submission">
        <header><strong>{workspace.employees.find(p=>p.id===item.authorId)?.name}</strong><small>{formatDay(item.createdAt)}</small></header>
        <p>{item.note}</p>
        {item.attachment && <span className="cw-inline"><FileText size={14}/>{item.attachment}</span>}
        {!!item.attachments?.length && <SavedAttachments files={item.attachments}/>}
      </article>)}
      {!task.submissions.length && <p className="cw-muted">No submissions yet.</p>}
      {editable && canSubmit(role,employee.id,task) && <form className="cw-section cw-form" onSubmit={async e=>{
        e.preventDefault();
        if (await draft.save({type:"submitTask",taskId,note:note.trim(),attachment:attachment.trim() || undefined},"Work submitted for review")) {
          setNote(""); setAttachment("");
        }
      }}>
        <h3>Submit For Review</h3>
        <label className="cw-field"><span>Submission Note</span>
          <textarea required rows={3} maxLength={8000} value={note} onChange={e=>setNote(e.target.value)} placeholder="What is ready for review?"/>
        </label>
        {draft.available ? <AttachmentField draft={draft}/> : <label className="cw-field"><span>Attachment Reference <small>(optional)</small></span>
          <input maxLength={255} value={attachment} onChange={e=>setAttachment(e.target.value)} placeholder="review-notes.pdf"/>
        </label>}
        {draft.error && <p role="alert" className="cw-error">{draft.error}</p>}
        <button className="cw-btn cw-primary" disabled={pending || draft.pending || !note.trim()}><CheckCheck size={16}/>{draft.pending ? "Submitting…" : "Submit Work"}</button>
      </form>}
      {reviewing && <form className="cw-section cw-form" onSubmit={e=>e.preventDefault()}>
        <h3>Review Submission</h3>
        <label className="cw-field"><span>Feedback</span>
          <textarea rows={2} maxLength={8000} value={feedback} onChange={e=>setFeedback(e.target.value)} placeholder="Describe any changes needed…"/>
        </label>
        <div className="cw-actions">
          <button className="cw-btn" type="button" disabled={pending || !feedback.trim()} onClick={()=>void review("changes")}>Request Changes</button>
          <button className="cw-btn cw-primary" type="button" disabled={pending} onClick={()=>void review("approve")}><Check size={16}/>Approve</button>
        </div>
      </form>}
    </>}
    {error && <p role="alert" className="cw-error">{error}</p>}
  </section>;
}
