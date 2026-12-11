"use client";

import { useState } from "react";
import { ChevronDown, MessageCircle, MessageSquarePlus, Send } from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { AttachmentList, Avatar, Drawer, Empty, FilterSelect, PageHeading } from "./elements";
import { Comments } from "./task-drawer";
import { useWorkMutation } from "./mutations";
import { accessibleProjects, formatDay } from "./work-logic";
import type { DiscussionThread, Employee } from "@/lib/domain";

function MessageFields({ body, setBody, attachment, setAttachment, members, label }: {
  body: string; setBody: (value: string) => void; attachment: string; setAttachment: (value: string) => void; members: Employee[]; label: string;
}) {
  return <>
    <label className="cw-field"><span>{label}</span><textarea rows={3} required maxLength={8000} value={body} onChange={e => setBody(e.target.value)} placeholder="Write to the project team…"/></label>
    <div className="cw-field-grid"><label className="cw-field"><span>Mention a teammate</span><select value="" onChange={e => { if (e.target.value) setBody((body && !body.endsWith(" ") ? body + " " : body) + "@" + e.target.value + " "); }}><option value="">Select a teammate</option>{members.map(person => <option key={person.id} value={person.name}>{person.name}</option>)}</select></label>
    <label className="cw-field"><span>Attachment name <small>(optional)</small></span><input value={attachment} maxLength={255} onChange={e => setAttachment(e.target.value)} placeholder="notes.pdf"/></label></div>
  </>;
}

function Thread({ thread, members }: { thread: DiscussionThread; members: Employee[] }) {
  const { workspace } = useCastle();
  const [expanded, setExpanded] = useState(false);
  const [reply, setReply] = useState("");
  const [file, setFile] = useState("");
  const { run, pending, error } = useWorkMutation();
  const person = workspace.employees.find(e => e.id === thread.authorId);
  return <article className="cw-thread"><button type="button" className="cw-thread-head" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Avatar person={person}/><span><strong>{thread.title}</strong><small>{person?.name} · {formatDay(thread.createdAt)}</small></span><span className="cw-thread-count"><MessageCircle size={14}/>{thread.comments.length}</span><ChevronDown size={16} style={{ transform: expanded ? "rotate(180deg)" : undefined }}/></button>
    {expanded && <div className="cw-thread-body"><p>{thread.body}</p><AttachmentList files={thread.attachments}/><Comments items={thread.comments}/><form className="cw-form" onSubmit={async e => { e.preventDefault(); if (await run({ type: "replyThread", threadId: thread.id, body: reply.trim(), attachment: file.trim() || undefined }, "Reply posted")) { setReply(""); setFile(""); } }}><MessageFields body={reply} setBody={setReply} attachment={file} setAttachment={setFile} members={members} label="Reply"/><button className="cw-btn cw-small" disabled={pending || !reply.trim()}><Send size={14}/>Post reply</button>{error && <p className="cw-error" role="alert">{error}</p>}</form></div>}
  </article>;
}

export function ProjectDiscussions({ projectId }: { projectId: string }) {
  const { workspace } = useCastle();
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [file, setFile] = useState("");
  const { run, pending, error } = useWorkMutation();
  const threads = workspace.threads.filter(thread => thread.projectId === projectId).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const project = workspace.projects.find(p => p.id === projectId);
  const members = workspace.employees.filter(p => project?.memberIds.includes(p.id) || project?.ownerId === p.id);
  return <section className="cw-discussions"><div className="cw-bar"><h3>Threads <span className="cw-counter">{threads.length}</span></h3><button className="cw-btn cw-small" onClick={() => setCreating(true)}><MessageSquarePlus size={15}/>New thread</button></div>
    {threads.length ? threads.map(thread => <Thread key={thread.id} thread={thread} members={members}/>) : <Empty title="No threads yet" message="Start a conversation with the project team."/>}
    {creating && <Drawer label="Project discussion" title="Start a thread" onClose={() => setCreating(false)} compact><form className="cw-form" onSubmit={async e => { e.preventDefault(); if (await run({ type: "createThread", projectId, title: title.trim(), body: body.trim(), attachment: file.trim() || undefined }, "Thread created")) { setTitle(""); setBody(""); setFile(""); setCreating(false); } }}>
      <label className="cw-field"><span>Subject</span><input autoFocus value={title} maxLength={180} required onChange={e => setTitle(e.target.value)} placeholder="Thread title"/></label><MessageFields body={body} setBody={setBody} attachment={file} setAttachment={setFile} members={members} label="Message"/><button className="cw-btn cw-primary" disabled={pending || !title.trim() || !body.trim()}>Create thread</button>{error && <p className="cw-error" role="alert">{error}</p>}</form></Drawer>}
  </section>;
}

export function DiscussionsScreen() {
  const { workspace, role, employee } = useCastle();
  const projects = accessibleProjects(workspace.projects, role, employee.id);
  const [selected, setSelected] = useState("");
  const projectId = projects.find(p => p.id === selected)?.id ?? projects[0]?.id;
  return <section className="cw-ui cw-screen"><PageHeading label="Collaboration" title="Discussions" description="Decisions, questions, and updates from your project teams."/><div className="cw-surface"><div className="cw-discussion-project"><FilterSelect label="Project" value={projectId ?? ""} onChange={setSelected} options={projects}/></div>{projectId ? <ProjectDiscussions key={projectId} projectId={projectId}/> : <Empty title="No project discussions available"/>}</div></section>;
}
