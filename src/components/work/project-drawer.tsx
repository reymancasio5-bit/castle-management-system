"use client";

import { LiquidSwitch } from "../ui/liquid-switch";
import { useState } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { Avatar, Drawer, Empty, TaskRows } from "./elements";
import { ProjectDiscussions } from "./discussions";
import { History } from "./task-drawer";
import { TaskForm } from "./task-form";
import { PersonPanel } from "./team-screen";
import { accessibleProjects, formatDay, isOverdue, visibleTasks } from "./work-logic";
import type { Employee } from "@/lib/domain";

export function ProjectDrawer({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { workspace, employee, role } = useCastle();
  const [tab, setTab] = useState("Overview");
  const [creating, setCreating] = useState(false);
  const [person, setPerson] = useState<Employee | null>(null);
  const project = accessibleProjects(workspace.projects, role, employee.id).find(p => p.id === projectId);
  if (!project) return <Drawer label="Project details" title="Project unavailable" onClose={onClose}><Empty title="This project is unavailable."/></Drawer>;
  const members = workspace.employees.filter(p => project.memberIds.includes(p.id) || p.id === project.ownerId);
  const tasks = visibleTasks(workspace.tasks, workspace.projects, role, employee.id).filter(t => t.projectId === project.id);
  const visibleTaskIds = new Set(tasks.map(t => t.id));
  const events = workspace.activity.filter(e => e.projectId === projectId && (!e.taskId || visibleTaskIds.has(e.taskId)));
  const done = tasks.filter(t => t.status === "Done").length;
  const progress = tasks.length ? Math.round(done / tasks.length * 100) : 0;
  const participates = role === "Administrator" || members.some(p => p.id === employee.id);
  const tabs = participates ? ["Overview", "Tasks", "Members", "Activity", "Discussion"] : ["Overview", "Tasks", "Members", "Activity"];
  return <Drawer label="Project" title={project.name} onClose={onClose}><p className="cw-lead">{project.description}</p><div className="cw-progress-heading"><span>Project progress</span><strong>{progress}%</strong></div><progress className="cw-progress" max={100} value={progress} aria-label="Project completion"/>
    <LiquidSwitch className="cw-tabs" aria-label="Project sections">{tabs.map(name => <button key={name} aria-pressed={name === tab} onClick={() => setTab(name)}>{name}</button>)}</LiquidSwitch>
    {tab === "Overview" && <><dl className="cw-facts"><div><dt>Project owner</dt><dd>{workspace.employees.find(p => p.id === project.ownerId)?.name}</dd></div><div><dt>Target date</dt><dd>{formatDay(project.targetDate)}</dd></div></dl><div className="cw-metrics"><div><strong>{done}/{tasks.length}</strong><small>Tasks complete</small></div><div><strong>{members.length}</strong><small>Members</small></div><div><strong>{tasks.filter(t => isOverdue(t)).length}</strong><small>Overdue</small></div></div><section className="cw-section"><h3>Upcoming work</h3><TaskRows tasks={tasks.filter(t => t.status !== "Done").sort((a,b) => a.dueDate.localeCompare(b.dueDate)).slice(0,4)}/></section></>}
    {tab === "Tasks" && <section className="cw-section"><div className="cw-bar"><h3>Project tasks <span className="cw-counter">{tasks.length}</span></h3>{participates && <button className="cw-btn cw-small" onClick={() => setCreating(true)}><Plus size={15}/>New task</button>}</div><TaskRows tasks={tasks}/></section>}
    {tab === "Members" && <section className="cw-section"><h3>Project team</h3>{members.map(member => <button key={member.id} className="cw-member" onClick={() => setPerson(member)}><Avatar person={member}/><span><strong>{member.name}</strong><small>{member.title}</small></span><ArrowUpRight size={16}/></button>)}</section>}
    {tab === "Activity" && <section className="cw-section"><h3>Project activity</h3><History events={events}/></section>}
    {tab === "Discussion" && <ProjectDiscussions projectId={projectId}/>}
    {creating && <TaskForm projectId={projectId} onClose={() => setCreating(false)}/>}
    {person && <PersonPanel person={person} onClose={() => setPerson(null)}/>}
  </Drawer>;
}
