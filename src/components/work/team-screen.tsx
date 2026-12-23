"use client";

import { hasPage, pageRole } from "@/lib/page-access";

import { useState } from "react";
import { ArrowUpRight, Mail, MessageCircle, Pencil, Search } from "lucide-react";
import { useMessenger } from "../messenger/context";
import type { Employee } from "@/lib/domain";
import { isActiveMember, teamLabel } from "@/lib/teams";
import { useCastle } from "@/components/castle-context";
import { MemberTeamEditor } from "../operations/access";
import { TaskForm } from "./task-form";
import { Avatar, Drawer, Empty, FilterSelect, PageHeading, TaskRows } from "./elements";
import { isOverdue, memberTasks, projectAccess } from "./work-logic";

export function PersonPanel({ person, onClose }: { person: Employee; onClose: () => void }) {
  const { workspace, employee, navigate, notify } = useCastle();
  const canWork = hasPage(employee, "work");
  const role = pageRole(employee,"work");
  const chat = useMessenger();
  const tasks = memberTasks(workspace.tasks, workspace.projects, employee).filter(t => t.assigneeId === person.id);
  const open = tasks.filter(t => t.status !== "Done");
  const [creating, setCreating] = useState(false);
  const completed = tasks.filter(t => t.status === "Done").sort((a,b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  const projects = workspace.projects.filter(p => projectAccess(p, employee, "projects"));
  const memberships = projects.filter(p => p.ownerId === person.id || p.memberIds.includes(person.id));
  return <Drawer compact title={person.name} label="Employee profile" onClose={onClose}>
    <div className="cw-profile-intro"><Avatar person={person}/><div>
      <strong>{person.title}</strong><small>{teamLabel(person.team)}</small>
      <small className="cw-inline"><Mail size={13}/>{person.email}</small>
      {employee.id === person.id && <button className="cw-btn cw-small" onClick={() => {onClose(); navigate("settings");}}><Pencil size={13}/>Edit profile</button>}
      {employee.id !== person.id && hasPage(employee, "messages") && chat?.contacts.some(c => c.id === person.id) &&
        <button className="cw-btn cw-small" onClick={() => void chat.start([person.id]).then(onClose).catch(error => notify(error.message))}>
          <MessageCircle size={14}/>Message
        </button>}
    </div></div>
    {canWork && <><div className="cw-metrics">
      <div><strong>{open.length}</strong><small>Open</small></div>
      <div><strong>{completed.length}</strong><small>Completed</small></div>
      <div><strong>{open.filter(t => isOverdue(t)).length}</strong><small>Overdue</small></div>
    </div>
    <p className="cw-muted">{open.reduce((sum,t) => sum + t.effort, 0)}h estimated · {memberships.map(p => p.name).join(", ") || "No shared projects"}</p></>}
    {employee.role === "Administrator" && <section className="cw-section">
      <h3>Team assignment</h3>
      <MemberTeamEditor key={person.team} person={person} />
    </section>}
    {canWork && <><section className="cw-section">
      <div className="cw-between"><h3>Current tasks</h3>
        {(role !== "Employee" || employee.id === person.id) &&
          <button className="cw-btn cw-primary cw-small" onClick={() => setCreating(true)}>Assign task</button>}
      </div>
      {open.length ? <TaskRows tasks={open}/> : <p className="cw-muted">No open tasks</p>}
    </section>
    <section className="cw-section"><h3>Completed tasks</h3>
      {completed.length ? <TaskRows tasks={completed}/> : <p className="cw-muted">No completed tasks yet</p>}
    </section>
    {creating && <TaskForm assigneeId={person.id} projectId={memberships[0]?.id ?? null} onClose={() => setCreating(false)}/>}</>}
  </Drawer>;
}

export function TeamScreen() {
  const { workspace, employee } = useCastle();
  const assigned = memberTasks(workspace.tasks, workspace.projects, employee);
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [selectedId, setSelected] = useState("");
  const people = workspace.employees.filter(isActiveMember);
  const selected = people.find(person => person.id === selectedId);
  const teams = [...new Set(people.map(person => teamLabel(person.team)))].sort();
  const selectedTeam = teams.includes(team) ? team : "";
  const filtered = people.filter(person => (!selectedTeam || teamLabel(person.team) === selectedTeam) && (person.name + " " + person.title).toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="cw-ui cw-screen"><PageHeading label="People" title="Team directory" description="Find teammates and see the work on their desks."/><div className="cw-surface"><div className="cw-bar"><h2>People <span className="cw-count">{people.length}</span></h2></div><div className="cw-search-line"><label className="cw-search"><Search size={17}/><input aria-label="Search employees" placeholder="Search by name or title…" value={search} onChange={e => setSearch(e.target.value)}/></label><FilterSelect label="Team" all="All teams" value={selectedTeam} onChange={setTeam} options={teams}/></div>
    {filtered.length ? <div className="cw-people-grid">{filtered.map(person => { const tasks = assigned.filter(t => t.assigneeId === person.id && t.status !== "Done"); return <button key={person.id} className="cw-person-card" onClick={() => setSelected(person.id)}><span className="cw-between"><Avatar person={person}/><ArrowUpRight size={16}/></span><strong>{person.name}</strong><span>{person.title}</span><small>{teamLabel(person.team)}</small>{hasPage(employee,"work") && <span className="cw-person-stats">{tasks.length} visible open · {tasks.reduce((sum,t) => sum + t.effort, 0)}h estimated</span>}</button>; })}</div> : <Empty title="No matching teammates" message="Try another name, title, or team."/>}
  </div>{selected && <PersonPanel person={selected} onClose={() => setSelected("")}/>}</section>;
}
