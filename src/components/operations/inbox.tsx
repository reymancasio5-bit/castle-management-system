"use client";

import { LiquidSwitch } from "../ui/liquid-switch";
import { useState } from "react";
import { ArrowUpRight, Bell, CheckCheck, Mail, MailOpen } from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { prettyDate, plural, visibleWork } from "./metrics";
import { Empty, PageHeading } from "./presentation";

export function InboxScreen() {
  const { workspace, employee, mutate, openTask, openProject } = useCastle();
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [saving, setSaving] = useState(false);
  const { tasks, projects } = visibleWork(workspace, employee, employee.role);
  const taskIds = new Set(tasks.map(t => t.id));
  const projectIds = new Set(projects.map(p => p.id));
  const messages = workspace.notifications.filter(item => item.recipientId === employee.id &&
    (item.taskId ? taskIds.has(item.taskId) : !item.projectId || projectIds.has(item.projectId))
  ).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const unread = messages.filter(item => !item.read);
  const visible = filter === "unread" ? unread : messages;
  async function markRead(notificationId?: string) {
    setSaving(true);
    try {
      await mutate(notificationId ? {type:"readNotification",notificationId} : {type:"readAll"}, notificationId ? "Notification marked as read." : "All notifications marked as read.");
      return true;
    } catch { return false; } finally { setSaving(false); }
  }
  return <div className="ops-page"><PageHeading label="Inbox" title="Your notifications" action={<button className="ops-btn" disabled={!unread.length || saving} onClick={() => void markRead()}><CheckCheck size={16}/> Mark all as read</button>}>
    Assignments, mentions, reminders and review requests for {employee.name}.</PageHeading>
    <div className="ops-inbox-toolbar"><LiquidSwitch className="ops-segment" aria-label="Filter notifications">{(["all","unread"] as const).map(value => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === "all" ? "All activity" : "Unread"}</button>)}</LiquidSwitch><span className="ops-muted" aria-live="polite">{plural(unread.length, "unread notification")}</span></div>
    <section key={filter} className="ops-card">{visible.length ? <ul className="ops-inbox-list">{visible.map(item => <li key={item.id} className={item.read ? "" : "is-unread"}>
      <span className="ops-icon-tile"><Bell size={18} aria-hidden /></span><div className="ops-inbox-copy"><span className="ops-kicker">{item.kind}</span><h2>{item.title}</h2><p>{item.body}</p>
      {(item.taskId || item.projectId) && <button className="ops-inline" disabled={saving} onClick={async () => {if (!item.read && !await markRead(item.id)) return; if (item.taskId) openTask(item.taskId); else if (item.projectId) openProject(item.projectId);}}>Open {item.taskId ? "task" : "project"} <ArrowUpRight size={13} /></button>}</div>
      <div className="ops-inbox-meta">
        <time dateTime={item.createdAt}>{prettyDate(item.createdAt)}</time>
        {item.read ? (
          <span className="ops-round" role="img" title="Read" aria-label="Read"><MailOpen size={16} /></span>
        ) : (
          <button className="ops-round" disabled={saving} title="Mark as read" aria-label={`Mark ${item.title} as read`} onClick={() => void markRead(item.id)}><Mail size={16}/></button>
        )}
      </div>
    </li>)}</ul> : <Empty>{filter === "unread" ? "You’re all caught up." : "Your inbox is empty."}</Empty>}</section>
  </div>;
}
