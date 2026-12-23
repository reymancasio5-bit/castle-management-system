"use client";

import { hasPage, pageRole } from "@/lib/page-access";

import { useState } from "react";
import { ArrowUpRight, CircleCheck, UsersRound } from "lucide-react";
import { useCastle } from "../castle-context";
import { Avatar, Status, TaskRows } from "../work/elements";
import { PersonPanel } from "../work/team-screen";
import type { Task } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";

const stages = ["To Do", "In Progress", "In Review", "Done", "Blocked"] as const;

export function Personnel({ tasks }: { tasks: Task[] }) {
  const { workspace, employee } = useCastle();
  const role = pageRole(employee,"dashboard");
  const [selected, select] = useState("");
  const [stage, filter] = useState<Task["status"]>();
  const people = role === "Employee" || !hasPage(employee,"team") ? [employee] : workspace.employees.filter(isActiveMember);
  const person = people.find(p => p.id === selected);
  const teams = [...new Set(people.map(p => p.team))];

  return <section className="roster cw-ui" aria-label="Personnel">
    <div className="pipeline" aria-label="Task pipeline">
      {stages.map(value => <button key={value} aria-pressed={stage === value}
        onClick={() => filter(stage === value ? undefined : value)}>
        <Status value={value}/><strong>{tasks.filter(t => t.status === value).length}</strong>
      </button>)}
    </div>
    {stage && <div className="stage-results" key={stage}>
      <div className="cw-between"><strong>{stage} tasks</strong><button className="cw-plain" onClick={() => filter(undefined)}>Clear filter</button></div>
      <TaskRows tasks={tasks.filter(t => t.status === stage)}/>
    </div>}
    {teams.map(team => {
      const members = people.filter(p => p.team === team);
      return <section key={team}>
        <h2><UsersRound size={18}/>{team}<span>{members.length}</span></h2>
        <div className="roster-grid">
          {members.map(p => {
            const assigned = tasks.filter(t => t.assigneeId === p.id);
            const open = assigned.filter(t => t.status !== "Done").sort((a,b) =>
              Number(b.status === "In Progress") - Number(a.status === "In Progress") || a.dueDate.localeCompare(b.dueDate));
            const current = open[0];
            return <button key={p.id} className="roster-card" aria-haspopup="dialog" onClick={() => select(p.id)}>
              <span className="roster-id"><Avatar person={p}/><span><strong>{p.name}</strong><small>{p.title}</small></span><ArrowUpRight size={16}/></span>
              <span className="roster-focus">{current?.title ?? "No open tasks"}</span>
              <span className="roster-meta">{current ? <Status value={current.status}/> : <span>Available</span>}
                {open.length > 1 && <span>+{open.length - 1}</span>}
                <span><CircleCheck size={14}/>{assigned.length - open.length} done</span>
              </span>
            </button>;
          })}
        </div>
      </section>;
    })}
    {person && <PersonPanel person={person} onClose={() => select("")}/>}
  </section>;
}
