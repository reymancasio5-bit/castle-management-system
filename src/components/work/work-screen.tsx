"use client";

import { LiquidSwitch } from "../ui/liquid-switch";
import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Columns3, List, Plus, Search, X } from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { Avatar, Empty, FilterSelect, PageHeading, Status } from "./elements";
import { TaskForm } from "./task-form";
import { accessibleProjects, deadlineFilters, emptyFilters, filterTasks, formatDay, isOverdue, sortChoices, taskPriorities, taskStatuses, visibleTasks, type Filters } from "./work-logic";

const perPage = 8;

export function WorkScreen() {
  const { workspace, employee, role, openTask } = useCastle();
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [sort, setSort] = useState<typeof sortChoices[number]>("Due soonest");
  const [view, setView] = useState<"List" | "Board">("List");
  const [pageNumber, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const projects = accessibleProjects(workspace.projects, role, employee.id);
  const tasks = visibleTasks(workspace.tasks, workspace.projects, role, employee.id);
  const filtered = filterTasks(tasks, filters, sort);
  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const page = Math.min(pageNumber, pages);
  const rows = filtered.slice((page - 1) * perPage, page * perPage);
  const update = (key: keyof Filters, value: string) => { setPage(1); setFilters(previous => ({ ...previous, [key]: value })); };
  return <section className="cw-ui cw-screen">
    <PageHeading label="Workspace" title="My work" description={role === "Employee" ? "Your assignments, priorities, and upcoming deadlines." : "Manage assignments and keep project work moving."} action={<button type="button" className="cw-btn cw-primary" onClick={() => setCreating(true)}><Plus size={16}/>New task</button>}/>
    <div className="cw-surface">
      <div className="cw-bar"><h2>Tasks <span className="cw-count">{tasks.length}</span></h2><LiquidSwitch className="cw-switch" aria-label="Task view">{(["List", "Board"] as const).map(name => <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>{name === "List" ? <List size={15}/> : <Columns3 size={15}/>} {name === "Board" ? "Kanban" : name}</button>)}</LiquidSwitch></div>
      <div className="cw-search-line"><label className="cw-search"><Search size={17}/><input aria-label="Search tasks" placeholder="Search tasks…" value={filters.search} onChange={e => update("search",e.target.value)}/></label>
      <FilterSelect label="Sort" value={sort} onChange={value => { setSort(value as typeof sort); setPage(1); }} options={sortChoices}/></div>
      <div className="cw-filters"><FilterSelect label="Project" value={filters.project} onChange={v => update("project",v)} options={projects} all="All projects"/><FilterSelect label="Priority" value={filters.priority} onChange={v => update("priority",v)} options={taskPriorities} all="All priorities"/>
      <FilterSelect label="Status" value={filters.status} onChange={v => update("status",v)} options={taskStatuses} all="All statuses"/><FilterSelect label="Deadline" value={filters.deadline} onChange={v => update("deadline",v)} options={deadlineFilters} all="Any deadline"/>
      {Object.values(filters).some(Boolean) && <button className="cw-plain" onClick={() => { setFilters(emptyFilters); setPage(1); }}><X size={13}/>Clear</button>}</div>
      {!filtered.length ? <Empty title="No matching tasks" message="Try another filter or create a task."/> : view === "List" ? <>
        <div className="cw-table-wrap"><table className="cw-table"><caption className="cw-sr">Workspace tasks</caption><thead><tr><th scope="col">Task</th><th scope="col">Assignee</th><th scope="col">Status</th><th scope="col">Priority</th><th scope="col">Due date</th></tr></thead>
        <tbody>{rows.map(task => { const person = workspace.employees.find(e => e.id === task.assigneeId); return <tr key={task.id}><td><button className="cw-table-link" onClick={() => openTask(task.id)}><strong>{task.title}</strong><small>{workspace.projects.find(p => p.id === task.projectId)?.name}</small></button></td><td><span className="cw-person"><Avatar person={person}/>{person?.name}</span></td><td><Status value={task.status}/></td><td>{task.priority}</td><td className={isOverdue(task) ? "cw-overdue" : ""}>{formatDay(task.dueDate)}</td></tr>; })}</tbody></table></div>
        <footer className="cw-pager"><span>{(page - 1) * perPage + 1}–{Math.min(page * perPage, filtered.length)} of {filtered.length} tasks</span><div><button aria-label="Previous page" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft size={16}/></button><span>Page {page} of {pages}</span><button aria-label="Next page" disabled={page === pages} onClick={() => setPage(page + 1)}><ChevronRight size={16}/></button></div></footer>
      </> : <div className="cw-board">{taskStatuses.map(status => { const column = filtered.filter(t => t.status === status); return <section className="cw-board-column" key={status}><h3><Status value={status}/><span>{column.length}</span></h3>{column.map(t => <button key={t.id} className="cw-board-card" onClick={() => openTask(t.id)}><small>{workspace.projects.find(p => p.id === t.projectId)?.name}</small><strong>{t.title}</strong><span className="cw-board-footer"><span><CalendarDays size={12}/>{formatDay(t.dueDate)}</span><Avatar person={workspace.employees.find(e => e.id === t.assigneeId)}/></span></button>)}</section>; })}</div>}
    </div>
    {creating && <TaskForm onClose={() => setCreating(false)}/>}
  </section>;
}
