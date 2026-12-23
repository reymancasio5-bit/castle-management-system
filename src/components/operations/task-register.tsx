"use client";

import { pageRole } from "@/lib/page-access";

import { useState, type ReactNode } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import {
  faArrowUpRightFromSquare, faCalendarDay, faChevronLeft, faChevronRight, faFileCircleCheck, faPen,
} from "@fortawesome/free-solid-svg-icons";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Task } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { useCastle } from "../castle-context";
import { readList, safeLink } from "../boards/column-values";
import { Avatar, Status } from "../work/elements";
import { Empty } from "./presentation";
import { dateKey, dayOffset, isOverdue, prettyDate } from "./metrics";
import { dailyAssignments, shortId, workloadByMember } from "./register-data";
import styles from "./register.module.css";

type RegisterProps = {
  tasks: Task[];
  filtered: Task[];
  rows: Task[];
  projects: ReadonlyMap<string | null, string>;
  pager: ReactNode;
  member: string;
  onMember: (id: string) => void;
  onEdit: (id: string) => void;
  filtering: boolean;
};

const palette = ["#28866c", "#5685d8", "#a078cf", "#e49a44", "#438ea9", "#d6657c", "#808d44"];

function PersonalWorkload({ tasks }: { tasks: Task[] }) {
  const open = tasks.filter(task => task.status !== "Done");
  const today = dateKey();
  const weekEnd = dayOffset(7);
  const hours = open.reduce((total, task) => total + task.effort, 0);
  return <dl className={styles.estimates}>
    <div><dt>Estimated Work</dt><dd>{+hours.toFixed(2)}h</dd></div>
    <div><dt>Due in the next 7 days</dt><dd>{open.filter(t => t.dueDate >= today && t.dueDate <= weekEnd).length}</dd></div>
    <div><dt>Overdue</dt><dd>{open.filter(t => isOverdue(t, today)).length}</dd></div>
  </dl>;
}

function Throughput({ tasks, filtered, member, onMember }: Pick<RegisterProps, "tasks" | "filtered" | "member" | "onMember">) {
  const { workspace, employee } = useCastle();
  const role = pageRole(employee, "work");
  const [week, setWeek] = useState(0);
  const { days, index, hasEarlier } = dailyAssignments(filtered, week);
  const stats = workloadByMember(tasks);
  const members = workspace.employees.filter(p => stats.has(p.id)).map((person, i) => {
    const { total, done } = stats.get(person.id)!;
    return { ...person, total, done, percent: Math.round(done / total * 100), color: palette[i % palette.length] };
  });
  const activeMembers = members.filter(isActiveMember);
  const range = prettyDate(days[0].date) + " – " + prettyDate(days[6].date) + ", " + days[6].date.slice(0, 4);
  const tick = { fill: "var(--op-muted)", fontSize: 12 };
  const maxDaily = Math.max(...days.map(day => day.total));

  return <section className={`ops-card ${styles.throughput}`} aria-label="Daily task throughput">
    <div className={styles.timeline}>
      <div className={styles.sectionTitle}>
        <h3>Daily Task Throughput</h3>
        {!!filtered.length && <div className={styles.pager}>
          {(index > 0 || hasEarlier) && <button className={styles.icon} disabled={!hasEarlier} aria-label="Earlier assignments" onClick={() => setWeek(index + 1)}><Icon icon={faChevronLeft}/></button>}
          <span aria-live="polite">{range}</span>
          {(index > 0 || hasEarlier) && <button className={styles.icon} disabled={!index} aria-label="Later assignments" onClick={() => setWeek(index - 1)}><Icon icon={faChevronRight}/></button>}
        </div>}
      </div>
      <small>Tasks by creation date{role !== "Employee" && " and team member"}</small>
      {filtered.length ? <div className={styles.chart}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={days} margin={{ left: 0, right: 0, top: 12, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--op-line)" strokeDasharray="4 4"/>
            <XAxis dataKey="date" tickFormatter={date => String(Number(date.slice(-2)))} tick={tick} interval={0} tickLine={false} axisLine={false} height={25}/>
            <YAxis allowDecimals={false} tickCount={Math.min(5, maxDaily + 1)} width={35} tickLine={false} axisLine={false} tick={tick}/>
            <Tooltip cursor={{ fill: "var(--active)", opacity: 0.45 }} labelFormatter={day => prettyDate(String(day))}
              itemStyle={{ color: "var(--op-ink)" }} contentStyle={{ fontSize: 13, borderRadius: 10, background: "var(--op-paper)", borderColor: "var(--op-line)" }}/>
            {members.map(p => <Bar key={p.id} dataKey={(day: typeof days[number]) => day.people?.get(p.id)}
              stackId="people" maxBarSize={38} name={p.name} fill={p.color} isAnimationActive={false}/>)}
          </BarChart>
        </ResponsiveContainer>
        <ul className="sr-only">{days.map(day => <li key={day.date}>{prettyDate(day.date)} · {day.total} tasks
          {members.map(p => day.people?.has(p.id) && <span key={p.id}> {p.name} {day.people.get(p.id)}</span>)}
        </li>)}</ul>
      </div> : <Empty>No daily assignments match these filters.</Empty>}
    </div>
    <div className={styles.workloads}>
      <h3>{role === "Employee" ? "My Workload" : "Team Workload"}</h3>
      <small>{!activeMembers.length ? "No tasks assigned to active members." : role === "Employee" ? "All Assigned Tasks" : "Select a member to filter tasks"}</small>
      <div className={styles.memberList}>
        {activeMembers.map(p => {
          const summary = <>
            <span><i style={{ background: p.color }}/><strong>{p.name}</strong><b>{p.total}</b></span>
            <span className={styles.track}><span style={{ background: p.color, width: p.percent + "%" }}/></span>
            <span>{p.total - p.done} open <span>{p.percent}% done</span></span>
          </>;
          return role === "Employee" ? <div key={p.id}>{summary}</div> :
            <button key={p.id} aria-pressed={member === p.id} onClick={() => onMember(member === p.id ? "" : p.id)}>{summary}</button>;
        })}
      </div>
      {role === "Employee" && <PersonalWorkload tasks={tasks}/>}
    </div>
  </section>;
}

function TaskActions({ task, onEdit }: { task: Task; onEdit: (id: string) => void }) {
  const { workspace } = useCastle();
  const board = workspace.boards.tasks;
  return <div className={styles.actions}>
    {board.columns.filter(column => column.type === "link").map(column => {
      const [url, label] = readList(board.cells[task.id]?.[column.id] ?? "");
      const href = safeLink(url);
      const name = label || column.name;
      return href && <a key={column.id} href={href} className={styles.icon} target="_blank" rel="noopener noreferrer" title={name} aria-label={name}>
        <Icon icon={/evidence|proof|closure/i.test(column.name) ? faFileCircleCheck : faArrowUpRightFromSquare}/>
      </a>;
    })}
    <button className={styles.icon} aria-label={`Edit ${task.title}`} title="Edit Task" onClick={() => onEdit(task.id)}><Icon icon={faPen}/></button>
  </div>;
}

export function TaskRegister({ tasks, filtered, rows, projects, pager, member, onMember, onEdit, filtering }: RegisterProps) {
  const { workspace, openTask } = useCastle();
  const [expanded, setExpanded] = useState(false);
  const active = filtered.filter(task => task.status !== "Done");
  const people = new Map(workspace.employees.map(p => [p.id, p]));
  const person = (task: Task) => <span className={styles.person}><Avatar person={people.get(task.assigneeId)}/>{people.get(task.assigneeId)?.name}</span>;
  const status = (task: Task) => <button className={styles.status} title="Open Task Progress" aria-label={task.title + " · " + task.status} onClick={() => openTask(task.id)}>
    <Status value={task.status}/>
  </button>;
  const title = (task: Task) => <button className={styles.taskName} onClick={() => openTask(task.id)}>{task.title}</button>;

  return <div className={styles.tasks}>
    {!!tasks.length && <Throughput tasks={tasks} filtered={filtered} member={member} onMember={onMember}/>}
    {!!filtered.length && <section aria-label="Active queue">
      <div className={styles.sectionTitle}>
        <h3>Active queue <span>{active.length}</span></h3>
        {active.length > 6 && <button className="ops-inline" onClick={() => setExpanded(!expanded)}>{expanded ? "Show Fewer" : "Show All " + active.length}</button>}
      </div>
      <div className={styles.queue}>
        {(expanded ? active : active.slice(0, 6)).map(task => <article className={styles.queueItem} key={task.id}>
          <div>{person(task)}{status(task)}</div>
          {title(task)}
          <small><span title={task.id}>#{shortId(task.id)}</span> · {projects.get(task.projectId)} · {task.priority} priority</small>
          <footer>
            <span className={isOverdue(task) ? styles.late : undefined}><Icon icon={faCalendarDay}/> {isOverdue(task) ? "Overdue" : "Due"} {prettyDate(task.dueDate)}</span>
            <TaskActions task={task} onEdit={onEdit}/>
          </footer>
        </article>)}
      </div>
      {!active.length && <p className="ops-muted">All matching tasks are complete.</p>}
    </section>}
    <section className={`ops-card ${styles.tableCard}`} aria-label="Task register">
      <div className={styles.sectionTitle}><h3>Task Register <span>{filtered.length}</span></h3>{pager}</div>
      {rows.length ? <table aria-label="Task register">
        <thead><tr>
          <th>ID</th><th>Date</th><th>Assigned To</th><th>Task / Deliverable</th><th>Status</th><th>Completed</th><th>Actions</th>
        </tr></thead>
        <tbody>{rows.map(task => <tr key={task.id}>
          <td title={task.id}>#{shortId(task.id)}</td>
          <td data-label="Created" title={new Date(task.createdAt).toLocaleString()}>{prettyDate(task.createdAt)}</td>
          <td>{person(task)}</td>
          <td>{title(task)}<small>{projects.get(task.projectId)}</small></td>
          <td>{status(task)}</td>
          <td data-label="Completed" title={task.completedAt && new Date(task.completedAt).toLocaleString()}>{task.status === "Done" && task.completedAt ? prettyDate(task.completedAt) : "—"}</td>
          <td><TaskActions task={task} onEdit={onEdit}/></td>
        </tr>)}</tbody>
      </table> : <Empty>{filtering ? "No tasks match these filters." : "No tasks assigned yet."}</Empty>}
    </section>
  </div>;
}
