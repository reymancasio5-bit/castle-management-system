"use client";

import { hasPage, pageRole } from "@/lib/page-access";

import { canDiscuss } from "../work/work-logic";
import { Personnel } from "./personnel";
import { OperationsRegister } from "./operations-register";
import { Activity, ArrowDown, ArrowUpRight, BriefcaseBusiness, CalendarDays, CheckCheck, Clock3, Layers3, Sparkles, UserPlus, UsersRound } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useCastle } from "@/components/castle-context";
import { isActiveMember } from "@/lib/teams";
import { dateKey, dayOffset, isOverdue, plural, prettyDate, progressByProject, visibleWork } from "./metrics";
import { Empty, PageHeading, SectionTitle, StandaloneProgress, TaskLink } from "./presentation";

export function DashboardScreen() {
  const { workspace, employee, openProject, navigate, openTask, mode, localAuth } = useCastle();
  const role = pageRole(employee,"dashboard");
  const canWork = hasPage(employee,"work");
  const canProjects = hasPage(employee,"projects");
  const { tasks, projects } = visibleWork(workspace, employee, employee.role);
  const gettingStarted = localAuth && canWork && canProjects && projects.length === 0 && tasks.length === 0 && role !== "Employee";
  const today = dateKey();
  const endWeek = dayOffset(7);
  const overdue = tasks.filter(task => isOverdue(task, today));
  const reviews = tasks.filter(task => task.status === "In Review");
  const active = tasks.filter(task => task.status !== "Done");
  const progress = progressByProject(tasks);
  const standalone = progress.get(null);
  const activeProjects = projects.filter(project => {
    const stats = progress.get(project.id);
    return stats && stats.count > stats.done;
  });
  const upcoming = active.filter(task => task.dueDate >= today && task.dueDate <= endWeek).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const completed = tasks.filter(task => task.completedAt && task.completedAt.slice(0, 10) >= dayOffset(-6) && task.status === "Done");
  const people = workspace.employees.filter(isActiveMember);
  const workload = role !== "Administrator" ? [] : people.map(person => ({ name: person.name, shortName: person.name.split(" ")[0], hours: active.filter(task => task.assigneeId === person.id).reduce((total, task) => total + task.effort, 0) }))
    .filter(person => person.hours > 0).sort((a, b) => b.hours - a.hours);
  const taskIds = new Set(tasks.map(task => task.id));
  const projectIds = new Set(projects.map(project => project.id));
  const activity = workspace.activity.filter(item => {
    if (!item.taskId && !item.projectId) return role === "Administrator" || item.actorId === employee.id;
    return (!item.taskId || taskIds.has(item.taskId)) && (!item.projectId || projectIds.has(item.projectId));
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const supporting = [...overdue, ...reviews, ...completed].filter((task, index, items) => items.findIndex(other => other.id === task.id) === index).slice(0, 2);
  const cards = [
    { label: "Active projects", value: activeProjects.length, icon: Layers3, hint: "With unfinished work" },
    { label: "Overdue tasks", value: overdue.length, icon: Clock3, hint: "Past their due date" },
    { label: "Pending reviews", value: reviews.length, icon: CheckCheck, hint: role === "Employee" ? "Awaiting feedback" : "Ready for feedback" },
    { label: "Upcoming deadlines", value: upcoming.length, icon: CalendarDays, hint: "In the next seven days" },
  ];
  return <div className="ops-page">
    <PageHeading label="Overview" title={role === "Administrator" ? "Organization overview" : role === "Manager" ? "Team overview" : "My overview"} action={
      <div className="ops-actions">
      {gettingStarted ? <button className="ops-btn" onClick={() => navigate("projects")}><Layers3 size={16} aria-hidden/>Open projects</button> :
      (canWork || canProjects) && <button className="ops-btn" onClick={() => {
        const panel = document.getElementById("property-operations");
        panel?.focus({ preventScroll: true });
        panel?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }}><ArrowDown size={16} aria-hidden/>View operations</button>}
      {employee.role === "Administrator" && <button className="ops-btn ops-primary" onClick={() => { window.location.hash = "castle/access/invite"; }}><UserPlus size={17} aria-hidden="true"/>Invite a user</button>}
      </div>}>
      {gettingStarted ? "Choose Add task in the Task Register to assign work. You can add a project later." : role === "Administrator" ? "Progress, workload and decisions across your workspace." : role === "Manager" ? "Follow your team’s delivery and review the work that needs you." : "Your assignments, upcoming deadlines and recent updates."}
    </PageHeading>
    {canWork && <Personnel tasks={tasks}/>}
    {(canWork || canProjects) && <OperationsRegister tasks={tasks} projects={projects}/>}
    {role === "Administrator" &&
      <div className="ops-stats">{cards.map(({ label, value, icon: Icon, hint }) => <article className="ops-stat" key={label}><span className="ops-stat-label"><Icon size={16} aria-hidden />{label}</span><strong>{value}</strong><small>{hint}</small></article>)}</div>}
    <div className="ops-grid">
      {role === "Administrator" && <>
      <section className="ops-card ops-chart-card"><SectionTitle icon={UsersRound} title="Estimated hours" detail="Unfinished assignments by team member." />
        {workload.length ? <div className="ops-chart-scroll"><div style={{height: Math.max(150, 34 * workload.length), width: "100%"}}><ResponsiveContainer width="100%" height="100%">
          <BarChart data={workload} layout="vertical" margin={{ top: 0, right: 24, left: 0, bottom: 0 }}><CartesianGrid horizontal={false} stroke="var(--op-grid,#e6e9e4)" />
            <XAxis type="number" allowDecimals={false} tick={{fill:"var(--op-tick,#667574)",fontSize:11}} axisLine={false} tickLine={false} unit="h" />
            <YAxis dataKey="shortName" type="category" width={65} tick={{fill:"var(--op-tick,#475966)",fontSize:12}} interval={0} axisLine={false} tickLine={false} />
            <Tooltip cursor={{fill:"var(--op-track,#edf4ee)"}} /><Bar dataKey="hours" name="Estimated hours" fill="var(--op-data,#4d8975)" radius={[0,5,5,0]} barSize={12} isAnimationActive={false} />
          </BarChart></ResponsiveContainer></div></div> : <Empty>No outstanding assignments.</Empty>}
        <details className="ops-details"><summary>Workload figures</summary><ul>{workload.map(person => <li key={person.name}>{person.name} · {person.hours}h</li>)}</ul></details>
      </section>
      <section className="ops-card ops-summary"><SectionTitle icon={Sparkles} title="Weekly summary" detail={mode === "demo" ? "Simulated AI summary" : "Calculated from workspace activity"} />
        <p>{plural(completed.length, "task")} completed in the last seven days. {plural(overdue.length, "task")} overdue and {reviews.length} awaiting review.</p>
        <div className="ops-stack">{supporting.map(task => <TaskLink key={task.id} task={task} />)}</div>
        {hasPage(employee,"assistant") && <button className="ops-inline" onClick={() => navigate("assistant")}>Open assistant <ArrowUpRight size={15} /></button>}
      </section>
      </>}
      <section className="ops-card"><SectionTitle icon={CalendarDays} title="Upcoming deadlines" />{upcoming.length ? upcoming.slice(0,5).map(task => <TaskLink key={task.id} task={task} />) : <Empty>No tasks due in the next seven days.</Empty>}</section>
      <section className="ops-card"><SectionTitle icon={CheckCheck} title={role === "Employee" ? "My submissions" : "Review queue"} />{reviews.length ? reviews.slice(0,5).map(task => <TaskLink key={task.id} task={task} />) : <Empty>All submissions have been reviewed.</Empty>}</section>
      <section className="ops-card"><SectionTitle icon={BriefcaseBusiness} title="Project progress" />
        {projects.map(project => {
          const { count, done } = progress.get(project.id) ?? { count: 0, done: 0 };
          const detail = <span><strong>{project.name}</strong><small>{done} of {count} tasks complete · Target {prettyDate(project.targetDate)}</small></span>;
          return canDiscuss(project, employee)
            ? <button className="ops-task-link" key={project.id} onClick={() => openProject(project.id)}>{detail}<ArrowUpRight size={16} /></button>
            : <div className="ops-task-link" key={project.id}>{detail}</div>;
        })}
        {standalone && <StandaloneProgress {...standalone}/>}
        {!projects.length && !standalone && <Empty>No projects assigned yet.</Empty>}
      </section>
      {role === "Administrator" && <section className="ops-card"><SectionTitle icon={CheckCheck} title="Employee performance" detail="Open assignments, overdue work and tasks completed in the last seven days."/>
        <div className="performance-scroll"><table><thead><tr><th>Employee</th><th>Open</th><th>Overdue</th><th>Completed</th></tr></thead><tbody>{people.map(person => <tr key={person.id}><th scope="row">{person.name}</th><td>{active.filter(t => t.assigneeId === person.id).length}</td><td>{overdue.filter(t => t.assigneeId === person.id).length}</td><td>{completed.filter(t => t.assigneeId === person.id).length}</td></tr>)}</tbody></table></div>
      </section>}
      <section className="ops-card"><SectionTitle icon={Activity} title="Recent activity" />{activity.length ? <ul className="ops-feed">{activity.map(item => <li key={item.id}><span className="ops-feed-dot" /><div><span>{workspace.employees.find(person => person.id === item.actorId)?.name} · {item.text}</span><small>{prettyDate(item.createdAt)}</small>{item.taskId && <button className="ops-inline" onClick={() => openTask(item.taskId!)}>Open task <ArrowUpRight size={13} /></button>}</div></li>)}</ul> : <Empty>No activity yet.</Empty>}</section>
    </div>
  </div>;
}
