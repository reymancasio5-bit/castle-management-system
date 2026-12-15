"use client";

import { LiquidSwitch } from "../ui/liquid-switch";
import { useState } from "react";
import { Check, CheckCheck, Clock3, Edit3, FileText, Send } from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { AttachmentList, Avatar, Drawer, Empty, Status } from "./elements";
import { TaskForm } from "./task-form";
import { canReview, canSubmit, formatDay, isOverdue, visibleTasks } from "./work-logic";
import { useWorkMutation } from "./mutations";
import type { Activity, Comment } from "@/lib/domain";

export function History({ events }: { events: Activity[] }) {
  const { workspace } = useCastle();
  if (!events.length) return <p className="cw-muted">No activity yet.</p>;
  return <ol className="cw-history">{[...events].sort((a,b) => b.createdAt.localeCompare(a.createdAt)).map(event => <li key={event.id}><Clock3 size={15}/><div><strong>{workspace.employees.find(p => p.id === event.actorId)?.name}</strong> {event.text}<small>{new Date(event.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</small></div></li>)}</ol>;
}

export function Comments({ items }: { items: Comment[] }) {
  const { workspace } = useCastle();
  return <div className="cw-comments">{items.map(item => { const author = workspace.employees.find(p => p.id === item.authorId); return <article key={item.id}><Avatar person={author}/><div><header><strong>{author?.name}</strong><small>{formatDay(item.createdAt)}</small></header><p>{item.body}</p>{!!item.attachments?.length && <AttachmentList files={item.attachments}/>}</div></article>; })}</div>;
}

export function TaskDrawer({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { workspace, role, employee, mode } = useCastle();
  const task = visibleTasks(workspace.tasks, workspace.projects, role, employee.id).find(t => t.id === taskId);
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState("");
  const [note, setNote] = useState("");
  const [attachment, setAttachment] = useState("");
  const [feedback, setFeedback] = useState("");
  const [tab, setTab] = useState("Details");
  const { run, pending, error } = useWorkMutation();
  if (!task) return <Drawer title="Task unavailable" label="Task details" onClose={onClose}><Empty title="This task is unavailable."/></Drawer>;
  const owner = workspace.employees.find(p => p.id === task.assigneeId);
  const project = workspace.projects.find(p => p.id === task.projectId);
  const manages = role === "Administrator" || (role === "Manager" && (project?.ownerId === employee.id || project?.memberIds.includes(employee.id)));
  const editable = manages || task.assigneeId === employee.id;
  const hasOpenReview = canReview(role, task.status) && manages;
  const stages = ["To Do", "In Progress", "In Review", "Done"];
  const level = stages.indexOf(task.status);
  const move = (status: "In Progress" | "Blocked" | "To Do") =>
    run({type:"updateTask", taskId, input:{status}}, "Task moved to " + status);
  return <Drawer title={task.title} label="Task details" onClose={onClose}>
    <div className="cw-between"><Status value={task.status}/>{editable && <button className="cw-btn cw-small" onClick={() => setEditing(true)}><Edit3 size={14}/>Edit task</button>}</div>
    <section className="task-path" aria-label="Task progress">
      <ol>{stages.map((name,i) => <li key={name} aria-current={i === level ? "step" : undefined}
        data-reached={i <= level}>{["Assigned","Working","Review","Completed"][i]}</li>)}</ol>
      {editable && <div className="cw-actions">
        {task.status === "To Do" && <button className="cw-btn cw-small cw-primary" disabled={pending} onClick={() => move("In Progress")}>Start work</button>}
        {task.status === "Blocked" && <button className="cw-btn cw-small cw-primary" disabled={pending} onClick={() => move("In Progress")}>Resume work</button>}
        {task.status === "In Progress" && <button className="cw-btn cw-small cw-primary" onClick={() => setTab("Submissions")}>Submit for review</button>}
        {hasOpenReview && <button className="cw-btn cw-small cw-primary" onClick={() => setTab("Submissions")}>Review work</button>}
        {["To Do","In Progress"].includes(task.status) && <button className="cw-btn cw-small" disabled={pending} onClick={() => move("Blocked")}>Mark blocked</button>}
        {task.status === "Done" && manages && <button className="cw-btn cw-small" disabled={pending} onClick={() => move("To Do")}>Reopen task</button>}
      </div>}
    </section>
    <dl className="cw-facts"><div><dt>Project</dt><dd>{project?.name}</dd></div><div><dt>Assignee</dt><dd className="cw-person"><Avatar person={owner}/>{owner?.name}</dd></div><div><dt>Due date</dt><dd className={isOverdue(task) ? "cw-overdue" : ""}>{formatDay(task.dueDate)}</dd></div><div><dt>Priority</dt><dd>{task.priority}</dd></div><div><dt>Estimated effort</dt><dd>{task.effort} hours</dd></div></dl>
    <LiquidSwitch className="cw-tabs" aria-label="Task sections">{["Details", "Submissions", "Activity"].map(name => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</LiquidSwitch>
    {tab === "Details" && <>
      <section className="cw-section"><h3>Description</h3><p className="cw-copy">{task.description || "No description added."}</p></section>
      <section className="cw-section"><h3>Subtasks <span className="cw-counter">{task.subtasks.filter(s => s.done).length}/{task.subtasks.length}</span></h3>{task.subtasks.length ? <div className="cw-checklist">{task.subtasks.map(subtask => <label key={subtask.id}><input type="checkbox" checked={subtask.done} disabled={!editable || pending} onChange={() => void run({ type: "toggleSubtask", taskId, subtaskId: subtask.id }, "Subtask updated")}/><span>{subtask.title}</span></label>)}</div> : <p className="cw-muted">No subtasks added.</p>}</section>
      <section className="cw-section"><h3>Attachments</h3>{task.attachments.length ? <AttachmentList files={task.attachments}/> : <p className="cw-muted">No files attached.</p>}</section>
      <section className="cw-section"><h3>Comments <span className="cw-counter">{task.comments.length}</span></h3><Comments items={task.comments}/><form className="cw-form" onSubmit={async e => { e.preventDefault(); if (await run({ type: "commentTask", taskId, body: comment.trim() }, "Comment posted")) setComment(""); }}><label className="cw-field"><span>New comment</span><textarea value={comment} maxLength={8000} rows={2} onChange={e => setComment(e.target.value)} placeholder="Add a comment…"/></label><button className="cw-btn cw-small" disabled={pending || !comment.trim()}><Send size={14}/>Post comment</button></form></section>
    </>}
    {tab === "Submissions" && <>
      <section className="cw-section"><h3>Submitted work</h3>{task.submissions.length ? task.submissions.map(s => <article key={s.id} className="cw-submission"><header><strong>{workspace.employees.find(p => p.id === s.authorId)?.name}</strong><small>{formatDay(s.createdAt)}</small></header><p>{s.note}</p>{s.attachment && <span className="cw-inline"><FileText size={14}/>{s.attachment}</span>}</article>) : <p className="cw-muted">No submissions yet.</p>}</section>
      {editable && canSubmit(role, employee.id, task) && <form className="cw-section cw-form" onSubmit={async e => { e.preventDefault(); if (await run({ type: "submitTask", taskId, note: note.trim(), attachment: attachment.trim() || undefined }, "Work submitted for review")) { setNote(""); setAttachment(""); } }}><h3>Submit for review</h3><label className="cw-field"><span>Submission note</span><textarea required rows={3} maxLength={8000} value={note} onChange={e => setNote(e.target.value)} placeholder="What is ready for review?"/></label><label className="cw-field"><span>{mode === "demo" ? "Demo attachment name" : "Attachment reference"} <small>(optional)</small></span><input maxLength={255} value={attachment} onChange={e => setAttachment(e.target.value)} placeholder="review-notes.pdf"/></label><button className="cw-btn cw-primary" disabled={pending || !note.trim()}><CheckCheck size={16}/>Submit work</button></form>}
      {hasOpenReview && <form className="cw-section cw-form" onSubmit={e => e.preventDefault()}><h3>Review submission</h3><label className="cw-field"><span>Feedback</span><textarea rows={2} maxLength={8000} value={feedback} onChange={e => setFeedback(e.target.value)} placeholder="Describe any changes needed…"/></label><div className="cw-actions"><button className="cw-btn" type="button" disabled={pending || !feedback.trim()} onClick={() => void run({ type: "reviewTask", taskId, decision: "changes", feedback: feedback.trim() }, "Changes requested")}>Request changes</button><button className="cw-btn cw-primary" type="button" disabled={pending} onClick={() => void run({ type: "reviewTask", taskId, decision: "approve", feedback: feedback.trim() }, "Submission approved")}><Check size={16}/>Approve</button></div></form>}
    </>}
    {tab === "Activity" && <section className="cw-section"><h3>Task activity</h3><History events={task.activity}/></section>}
    {error && <p role="alert" className="cw-error">{error}</p>}
    {editing && <TaskForm task={task} onClose={() => setEditing(false)}/>}
  </Drawer>;
}
