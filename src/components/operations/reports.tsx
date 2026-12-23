"use client";

import { useState } from "react";
import { ChartNoAxesColumnIncreasing, CircleAlert, Download, FolderOpen } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { projectAccess } from "../work/work-logic";
import { useCastle } from "@/components/castle-context";
import { projectLabels } from "../work/work-logic";
import { csvFromRows, dateKey, insideDateRange, isOverdue, plural, prettyDate, progressByProject, visibleWork } from "./metrics";
import { Empty, PageHeading, SectionTitle, StandaloneProgress, TaskLink } from "./presentation";

export function ReportsScreen() {
  const { workspace, employee, role, openProject } = useCastle();
  const [team, setTeam] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const scoped = visibleWork(workspace, employee, role);
  const people = new Map(workspace.employees.map(person => [person.id, person]));
  const projects = projectLabels(scoped.projects);
  const teams = [...new Set(scoped.tasks.map(task => people.get(task.assigneeId)?.team).filter((value): value is string => Boolean(value)))].sort();
  const invalid = start && end && start > end;
  const tasks = scoped.tasks.filter(task => insideDateRange(task.dueDate, start, end) && (!team || people.get(task.assigneeId)?.team === team));
  const overdue = tasks.filter(task => isOverdue(task)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const done = tasks.filter(task => task.status === "Done");
  const progress = progressByProject(tasks);
  const standalone = progress.get(null);
  const completions = new Map<string, number>();
  for (const task of done) {
    if (!task.completedAt) continue;
    const week = new Date(task.completedAt);
    week.setDate(week.getDate() - (week.getDay() + 6) % 7);
    const key = dateKey(week);
    completions.set(key, (completions.get(key) ?? 0) + 1);
  }
  const trend = [...completions].sort(([a], [b]) => a.localeCompare(b)).map(([week, count]) => ({ week: prettyDate(week), count }));
  function exportCsv() {
    const rows = [["Task", "Project", "Assignee", "Team", "Priority", "Status", "Due date", "Effort (hours)", "Completed"]];
    for (const task of tasks) {
      const person = people.get(task.assigneeId);
      rows.push([task.title, projects.get(task.projectId) ?? "", person?.name ?? "", person?.team ?? "", task.priority, task.status, task.dueDate, String(task.effort), task.completedAt?.slice(0,10) ?? ""]);
    }
    const url = URL.createObjectURL(new Blob(["\uFEFF", csvFromRows(rows)], {type:"text/csv;charset=utf-8;"}));
    const download = document.createElement("a");
    download.href = url;
    download.download = `castle-report-${dateKey()}.csv`;
    download.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="ops-page"><PageHeading label="Reports" title="Delivery Reports" action={<button className="ops-btn ops-primary" onClick={exportCsv} disabled={!tasks.length}><Download size={16}/> Export CSV</button>}>
    Track project completion and outstanding work across the selected assignments.</PageHeading>
    <div className="ops-card ops-filters"><label>Team<select value={team} onChange={event => setTeam(event.target.value)}><option value="">All Teams</option>{teams.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>Due From<input type="date" value={start} max={end || undefined} onChange={event => setStart(event.target.value)} /></label>
      <label>Due Through<input type="date" value={end} min={start || undefined} onChange={event => setEnd(event.target.value)} /></label>
      <button type="button" className="ops-btn" onClick={() => {setTeam("");setStart("");setEnd("");}} disabled={!team && !start && !end}>Reset</button>
      <span className="ops-muted" aria-live="polite">{plural(tasks.length, "matching task")}</span>
      {invalid && <span role="alert" className="ops-error">Choose an end date on or after the start date.</span>}
    </div>
    <section className="ops-card"><SectionTitle icon={ChartNoAxesColumnIncreasing} title="Completion Trend" detail="Completed assignments grouped by the week they were finished." />
      {trend.length ? <><div style={{width:"100%",height:200}}><ResponsiveContainer width="100%" height="100%"><AreaChart data={trend} margin={{top:12,left:0,right:18,bottom:0}}>
        <CartesianGrid vertical={false} stroke="var(--op-grid,#e1e8e3)" /><XAxis dataKey="week" axisLine={false} tickLine={false} tick={{fill:"var(--op-tick,#586974)",fontSize:12}}/><YAxis width={30} allowDecimals={false} axisLine={false} tickLine={false} tick={{fill:"var(--op-tick,#586974)",fontSize:12}} />
        <Tooltip /><Area type="linear" dataKey="count" name="Tasks completed" stroke="var(--op-data,#33755d)" fill="var(--op-tint,#dceddf)" strokeWidth={2} dot={{r:4}} isAnimationActive={false}/></AreaChart></ResponsiveContainer></div>
        <details className="ops-details"><summary>Completion Figures</summary><ul>{trend.map(row => <li key={row.week}>Week of {row.week} · {plural(row.count,"completion")}</li>)}</ul></details></> : <Empty>No completions in this selection.</Empty>}</section>
    <div className="ops-grid"><section className="ops-card"><SectionTitle icon={FolderOpen} title="Project Progress" />
      {scoped.projects.map(project => {
        const stats = progress.get(project.id);
        if (!stats) return null;
        return <button className="ops-progress-row" key={project.id} disabled={!projectAccess(project,employee)} onClick={() => openProject(project.id)}>
          <span><strong>{project.name}</strong><small>{stats.done} / {stats.count} complete</small></span>
          <progress value={stats.done} max={stats.count} aria-label={`${project.name} completion`}/>
        </button>;
      })}
      {standalone && <StandaloneProgress {...standalone}/>}
      {!progress.size && <Empty>No projects match these filters.</Empty>}
      </section>
      <section className="ops-card"><SectionTitle icon={CircleAlert} title="Overdue Work" detail={plural(overdue.length, "unfinished task") + " past due."} />{overdue.length ? overdue.map(task => <TaskLink key={task.id} task={task}/>) : <Empty>No overdue work in this selection.</Empty>}</section></div>
  </div>;
}
