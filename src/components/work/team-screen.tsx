"use client";

import { useState } from "react";
import { ArrowUpRight, Mail, Search } from "lucide-react";
import type { Employee } from "@/lib/domain";
import { useCastle } from "@/components/castle-context";
import { Avatar, Drawer, Empty, FilterSelect, PageHeading, TaskRows } from "./elements";
import { isOverdue, visibleTasks } from "./work-logic";

export function PersonPanel({ person, onClose }: { person: Employee; onClose: () => void }) {
  const { workspace, role, employee } = useCastle();
  const tasks = visibleTasks(workspace.tasks, workspace.projects, role, employee.id).filter(t => t.assigneeId === person.id);
  const open = tasks.filter(t => t.status !== "Done");
  return <Drawer title={person.name} label="Employee profile" onClose={onClose}><div className="cw-profile-intro"><Avatar person={person}/><div><strong>{person.title}</strong><small>{person.team} · {person.role}</small></div></div><p className="cw-inline cw-muted"><Mail size={15}/>{person.email}</p><div className="cw-metrics"><div><strong>{open.length}</strong><small>Open tasks</small></div><div><strong>{open.reduce((sum,t) => sum + t.effort, 0)}h</strong><small>Estimated work</small></div><div><strong>{open.filter(t => isOverdue(t)).length}</strong><small>Overdue</small></div></div><section className="cw-section"><h3>Assigned tasks</h3><TaskRows tasks={tasks}/></section></Drawer>;
}

export function TeamScreen() {
  const { workspace, role, employee } = useCastle();
  const assigned = visibleTasks(workspace.tasks, workspace.projects, role, employee.id);
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [selected, setSelected] = useState<Employee | null>(null);
  const teams = [...new Set(workspace.employees.map(person => person.team))].sort();
  const filtered = workspace.employees.filter(person => (!team || person.team === team) && (person.name + " " + person.title).toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="cw-ui cw-screen"><PageHeading label="People" title="Team directory" description="Find teammates and see the work on their desks."/><div className="cw-surface"><div className="cw-bar"><h2>People <span className="cw-count">{workspace.employees.length}</span></h2></div><div className="cw-search-line"><label className="cw-search"><Search size={17}/><input aria-label="Search employees" placeholder="Search by name or title…" value={search} onChange={e => setSearch(e.target.value)}/></label><FilterSelect label="Team" all="All teams" value={team} onChange={setTeam} options={teams}/></div>
    {filtered.length ? <div className="cw-people-grid">{filtered.map(person => { const tasks = assigned.filter(t => t.assigneeId === person.id && t.status !== "Done"); return <button key={person.id} className="cw-person-card" onClick={() => setSelected(person)}><span className="cw-between"><Avatar person={person}/><ArrowUpRight size={16}/></span><strong>{person.name}</strong><span>{person.title}</span><small>{person.team}</small><span className="cw-person-stats">{tasks.length} visible open · {tasks.reduce((sum,t) => sum + t.effort, 0)}h estimated</span></button>; })}</div> : <Empty title="No matching teammates" message="Try another name, title, or team."/>}
  </div>{selected && <PersonPanel person={selected} onClose={() => setSelected(null)}/>}</section>;
}
