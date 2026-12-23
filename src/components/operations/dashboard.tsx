"use client";

import { useState, type ReactNode } from "react";
import {
  Activity, ArrowDown, ArrowUpRight, CalendarDays, CheckCheck, ChevronRight,
  CircleCheck, Clock3, FolderKanban, Layers3, ListChecks, Sparkles, UserPlus, UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { statuses, type Employee, type Project, type Task } from "@/lib/domain";
import { hasPage, pageRole } from "@/lib/page-access";
import { isActiveMember } from "@/lib/teams";
import { workScope } from "@/lib/work-access";
import { Avatar, Drawer, TaskRows } from "../work/elements";
import { Personnel } from "./personnel";
import { OperationsRegister } from "./operations-register";
import { dateKey, dayOffset, isOverdue, plural, prettyDate, progressByProject, visibleWork } from "./metrics";
import { Empty } from "./presentation";
import styles from "./dashboard.module.css";

const statusColors = {
  "To Do": "#68c9ff", "In Progress": "#ae9bff", "In Review": "#ffcd78",
  Done: "#46e0b0", Blocked: "#ff899f",
} satisfies Record<Task["status"], string>;
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const fullDate = new Intl.DateTimeFormat("en-US", { dateStyle: "full" });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

function jumpTo(id: string) {
  const section = document.getElementById(id);
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

function PanelTitle({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return <header className={styles.panelTitle}>
    <h2><Icon size={18} aria-hidden/>{title}</h2>
    {children}
  </header>;
}

function Metric({ label, value, icon: Icon, tone, onClick }: {
  label: string; value: number; icon: LucideIcon; tone: string; onClick: () => void;
}) {
  return <button type="button" className={styles.metric} data-tone={tone} onClick={onClick}>
    <span className={styles.metricIcon}><Icon size={21} aria-hidden/></span>
    <span className={styles.metricLabel}>{label}</span>
    <strong>{number.format(value)}</strong>
    <ArrowUpRight className={styles.corner} size={16} aria-hidden/>
  </button>;
}

// Each segment is proportional to the number of visible tasks in that state.
function TaskStatus({ tasks, completed, onSelect }: {
  tasks: Task[]; completed: number; onSelect: (status: Task["status"]) => void;
}) {
  const { employee, navigate } = useCastle();
  const counts = new Map<Task["status"], number>();
  for (const task of tasks) counts.set(task.status, (counts.get(task.status) ?? 0) + 1);
  const breakdown = statuses.map(status => ({
    status, count: counts.get(status) ?? 0, color: statusColors[status],
  }));
  const total = tasks.length;
  const percent = total ? Math.round(100 * (counts.get("Done") ?? 0) / total) : 0;

  return <section className={styles.status} aria-label="Task Status">
    <svg className={styles.waves} viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden>
      {Array.from({ length: 24 }, (_, i) => <path key={i}
        d={`M-20 ${24 + i * 6} C160 ${225 - i * 4} 310 ${32 + i * 6} 470 ${96 + i * 3} Q552 ${133 + i * 2} 620 ${14 + i * 6}`}/>)}
    </svg>
    <PanelTitle icon={ListChecks} title="Task Status">
      <span className={styles.complete}>{percent}% Complete</span>
    </PanelTitle>
    <div className={styles.distribution}>
      <div className={styles.ring} aria-hidden>
        <svg viewBox="0 0 200 200" fill="none">
          <circle cx="100" cy="100" r="96" pathLength="60" stroke="#dcf5ff" opacity=".38" strokeDasharray=".17 .83" strokeWidth="4"/>
          <circle cx="100" cy="100" r="78" stroke="#ffffff20" strokeWidth="19"/>
          {breakdown.map(({ status, count, color }, i) => {
            if (!count) return null;
            const length = 100 * count / total;
            const offset = breakdown.slice(0, i).reduce((sum, part) => sum + part.count, 0) * 100 / total;
            const gap = count === total ? 0 : Math.min(length * .15, 1);
            return <circle key={status} cx="100" cy="100" r="78" pathLength="100" transform="rotate(-90 100 100)"
              stroke={color} strokeWidth="19" strokeDasharray={`${length - gap} ${100 - length + gap}`} strokeDashoffset={-offset}/>;
          })}
          <circle cx="100" cy="100" r="59" fill="#0e214d33" stroke="#ffffff26"/>
        </svg>
        <div><strong>{number.format(total)}</strong>{total === 1 ? "Task" : "Tasks"}</div>
      </div>
      <div className={styles.legend}>
        {breakdown.map(({ status, count, color }) => <button type="button" key={status} aria-haspopup="dialog"
          onClick={() => onSelect(status)} aria-label={status + " · " + plural(count, "task")}>
          <i style={{backgroundColor: color}}/>{status}<b>{number.format(count)}</b><ChevronRight size={14} aria-hidden/>
        </button>)}
      </div>
    </div>
    <div className={styles.summary}>
      <span><CircleCheck size={16} aria-hidden/>{completed} completed in the last 7 days</span>
      {hasPage(employee, "assistant") && <button type="button" onClick={() => navigate("assistant")}><Sparkles size={15} aria-hidden/>Open Assistant</button>}
    </div>
  </section>;
}

function TaskList({ tasks, people, empty }: { tasks: Task[]; people: Map<string, Employee>; empty: string }) {
  const { openTask } = useCastle();
  if (!tasks.length) return <Empty>{empty}</Empty>;
  return <div className={styles.taskList}>
    {tasks.map(task => {
      const owner = people.get(task.assigneeId);
      return <button type="button" key={task.id} onClick={() => openTask(task.id)}>
        <Avatar person={owner}/>
        <span><strong title={task.title}>{task.title}</strong><small>{owner?.name ?? "Unassigned"}</small></span>
        <time dateTime={task.dueDate} data-late={isOverdue(task)}>{prettyDate(task.dueDate)}</time>
        <ChevronRight size={15} aria-hidden/>
      </button>;
    })}
  </div>;
}

function Schedule({ tasks, people, today }: { tasks: Task[]; people: Map<string, Employee>; today: string }) {
  const [selected, setSelected] = useState("");
  const shown = selected ? tasks.filter(task => task.dueDate === selected) : tasks;
  const start = new Date(today + "T12:00:00");
  const week = Array.from({ length: 7 }, (_, i) => dayOffset(i, start));
  return <section className={styles.panel} aria-label="Upcoming Deadlines">
    <PanelTitle title="Upcoming Deadlines" icon={CalendarDays}>
      {selected ? <button className={styles.link} type="button" onClick={() => setSelected("")}>Show All Days</button>
        : <span>{prettyDate(today)} – {prettyDate(week[6])}</span>}
    </PanelTitle>
    <div className={styles.week} role="group" aria-label="Filter Deadlines By Day">
      {week.map(day => {
        const date = new Date(day + "T12:00:00");
        const count = tasks.filter(task => task.dueDate === day).length;
        return <button key={day} type="button" aria-pressed={selected === day} data-busy={count > 0}
          aria-current={day === today ? "date" : undefined} onClick={() => setSelected(selected === day ? "" : day)}
          aria-label={fullDate.format(date) + " · " + plural(count, "deadline")}>
          {weekday.format(date)}<b>{date.getDate()}</b>
        </button>;
      })}
    </div>
    <div key={selected} aria-live="polite" className={styles.agenda}>
      <TaskList tasks={shown} people={people} empty={selected ? "No open tasks due on this day." : "No open tasks due in the next seven days."}/>
    </div>
  </section>;
}

function ProjectProgress({ tasks, projects }: { tasks: Task[]; projects: Project[] }) {
  const { openProject, navigate, employee } = useCastle();
  const progress = progressByProject(tasks);
  const standalone = progress.get(null);
  return <section className={styles.panel} id="project-progress" tabIndex={-1}>
    <PanelTitle title="Project Progress" icon={FolderKanban}>
      {hasPage(employee, "projects") && <button className={styles.link} type="button" onClick={() => navigate("projects")}>View Projects <ArrowUpRight size={15} aria-hidden/></button>}
    </PanelTitle>
    <div className={styles.projects}>
      {projects.map(project => {
        const { count, done } = progress.get(project.id) ?? {count: 0, done: 0};
        return <button type="button" key={project.id} onClick={() => openProject(project.id)}>
          <span><strong>{project.name}</strong><small>Target {prettyDate(project.targetDate)}</small></span>
          <progress value={done} max={count || 1} aria-label={project.name + " task completion"}/>
          <span><small>{count ? done + " of " + plural(count, "task") + " complete" : "No tasks yet"}</small>
            {count > 0 && <b>{Math.round(100 * done / count)}%</b>}</span>
        </button>;
      })}
      {standalone && <div><span><strong>No Project</strong><small>{standalone.done} of {standalone.count} complete</small></span>
        <progress value={standalone.done} max={standalone.count} aria-label="Standalone task completion"/></div>}
      {!projects.length && !standalone && <Empty>No projects assigned yet.</Empty>}
    </div>
  </section>;
}

function Performance({ people, active, completed }: { people: Employee[]; active: Task[]; completed: Task[] }) {
  const figures = new Map(people.map(person => [person.id, { person, open: 0, late: 0, hours: 0, done: 0 }]));
  for (const task of active) {
    const row = figures.get(task.assigneeId);
    if (row) {
      row.open++;
      row.hours += task.effort;
      if (isOverdue(task)) row.late++;
    }
  }
  for (const task of completed) {
    const row = figures.get(task.assigneeId);
    if (row) row.done++;
  }
  const rows = [...figures.values()].sort((a, b) => b.hours - a.hours);
  const max = rows[0]?.hours || 1;
  return <section className={styles.panel}>
    <PanelTitle title="Employee Performance" icon={UsersRound}>
      <button className={styles.link} type="button" onClick={() => jumpTo("team-profiles")}>Profiles <ArrowDown size={14} aria-hidden/></button>
    </PanelTitle>
    <div className={styles.performance}>
      <table aria-label="Employee Performance">
        <thead><tr><th>Member</th><th>Workload</th><th>Open</th><th>Late</th><th>Done</th></tr></thead>
        <tbody>{rows.map(({ person, hours, open, late, done }) => <tr key={person.id}>
          <th scope="row"><span><Avatar person={person}/><strong title={person.name}>{person.name}</strong></span></th>
          <td><span><progress value={hours} max={max} aria-label={person.name + " estimated hours"}/>{number.format(hours)}h</span></td>
          <td>{open}</td><td data-late={late > 0}>{late}</td><td>{done}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <small className={styles.caption}>Workload shows estimated hours for open tasks. Done covers the last 7 days.</small>
  </section>;
}

function RecentActivity({ people, tasks, projects }: { people: Map<string, Employee>; tasks: Task[]; projects: Project[] }) {
  const { employee, workspace, openTask } = useCastle();
  const role = pageRole(employee, "dashboard");
  const { canRead } = workScope(employee, workspace.projects, workspace.tasks);
  const taskIds = new Set(tasks.map(task => task.id));
  const projectIds = new Set(projects.map(project => project.id));
  const activity = workspace.activity.filter(item => {
    if (!item.taskId && !item.projectId) return role === "Administrator" || item.actorId === employee.id;
    return canRead(item) && (!item.taskId || taskIds.has(item.taskId)) && (!item.projectId || projectIds.has(item.projectId));
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  return <section className={styles.panel}>
    <PanelTitle title="Recent Activity" icon={Activity}/>
    {activity.length ? <ul className={styles.feed}>{activity.map(item => {
      const actor = people.get(item.actorId);
      const content = <><Avatar person={actor}/><span><strong>{actor?.name ?? "Team Member"}</strong> · {item.text}</span>
        <time dateTime={item.createdAt}>{prettyDate(item.createdAt)}</time></>;
      return <li key={item.id}>{item.taskId
        ? <button type="button" onClick={() => openTask(item.taskId!)}>{content}</button>
        : <div>{content}</div>}</li>;
    })}</ul> : <Empty>No activity yet.</Empty>}
  </section>;
}

export function DashboardScreen() {
  const { workspace, employee, navigate, localAuth } = useCastle();
  const [filter, setFilter] = useState<Task["status"] | "Overdue" | "Upcoming">();
  const role = pageRole(employee, "dashboard");
  const canWork = hasPage(employee, "work");
  const canProjects = hasPage(employee, "projects");
  const { tasks, projects } = visibleWork(workspace, employee, employee.role);
  const gettingStarted = localAuth && canWork && canProjects && !projects.length && !tasks.length && role !== "Employee";
  const today = dateKey();
  const endWeek = dayOffset(6);
  const startWeek = dayOffset(-6);
  const active = tasks.filter(task => task.status !== "Done").sort((a,b) => a.dueDate.localeCompare(b.dueDate));
  const overdue = active.filter(task => isOverdue(task, today));
  const upcoming = active.filter(task => task.dueDate >= today && task.dueDate <= endWeek);
  const reviews = active.filter(task => task.status === "In Review");
  const activeProjectIds = new Set(active.map(task => task.projectId));
  const activeProjects = projects.filter(project => activeProjectIds.has(project.id));
  const completed = tasks.filter(task => {
    if (task.status !== "Done" || !task.completedAt) return false;
    const day = dateKey(new Date(task.completedAt));
    return day >= startWeek && day <= today;
  });
  const people = new Map(workspace.employees.map(person => [person.id, person]));
  const selected = filter === "Overdue" ? overdue : filter === "Upcoming" ? upcoming : filter ? tasks.filter(task => task.status === filter) : [];
  const label = filter === "Upcoming" ? "Upcoming Deadlines" : filter === "Overdue" ? "Overdue Tasks" : filter;

  return <div className={`ops-page ${styles.dashboard}`}>
    <header className={styles.heading}>
      <div>
        <h1>{role === "Administrator" ? "Organization Overview" : role === "Manager" ? "Team Overview" : "My Overview"}</h1>
        <time dateTime={today}><CalendarDays size={15} aria-hidden/>{fullDate.format(new Date(today + "T12:00:00"))}</time>
      </div>
      <div className={styles.actions}>
        {gettingStarted ? <button onClick={() => navigate("projects")}><Layers3 size={16} aria-hidden/>Open Projects</button>
          : (canWork || canProjects) && <button onClick={() => jumpTo("property-operations")}><ArrowDown size={16} aria-hidden/>View Operations</button>}
        {employee.role === "Administrator" && <button className={styles.primary} onClick={() => { window.location.hash = "castle/access/invite"; }}><UserPlus size={16} aria-hidden/>Invite A User</button>}
      </div>
    </header>
    {gettingStarted && <p>Choose Add Task in the Task Register to assign work. You can add a project later.</p>}
    {canWork && <>
      <section aria-label="Work Summary" className={styles.metrics}>
        {canProjects && <Metric label="Active Projects" value={activeProjects.length} tone="blue" icon={Layers3} onClick={() => jumpTo("project-progress")}/>}
        <Metric label="Overdue Tasks" value={overdue.length} tone="rose" icon={Clock3} onClick={() => setFilter("Overdue")}/>
        <Metric label="Pending Reviews" value={reviews.length} tone="violet" icon={CheckCheck} onClick={() => setFilter("In Review")}/>
        <Metric label="Upcoming Deadlines" value={upcoming.length} tone="teal" icon={CalendarDays} onClick={() => setFilter("Upcoming")}/>
      </section>
      <div className={styles.grid}>
        <TaskStatus tasks={tasks} completed={completed.length} onSelect={setFilter}/>
        <Schedule tasks={upcoming} people={people} today={today} key={today}/>
      </div>
    </>}
    <div className={styles.grid}>
      {(canProjects || tasks.some(task => task.projectId === null)) && <ProjectProgress tasks={tasks} projects={projects}/>}
      {role === "Administrator" && canWork && hasPage(employee, "team") &&
        <Performance people={workspace.employees.filter(isActiveMember)} active={active} completed={completed}/>}
      {canWork && <section className={styles.panel}>
        <PanelTitle icon={CheckCheck} title={role === "Employee" ? "My Submissions" : "Review Queue"}>
          <span>{plural(reviews.length, "task")}</span>
        </PanelTitle>
        <TaskList tasks={reviews} people={people} empty="No submissions awaiting review."/>
      </section>}
      <RecentActivity people={people} tasks={tasks} projects={projects}/>
    </div>
    {canWork && <div className={styles.profiles} id="team-profiles" tabIndex={-1}><Personnel tasks={tasks}/></div>}
    {(canWork || canProjects) && <OperationsRegister tasks={tasks} projects={projects}/>}
    {canWork && label && <Drawer title={label} label="Tasks" onClose={() => setFilter(undefined)}>
      <TaskRows tasks={selected}/>
    </Drawer>}
  </div>;
}
