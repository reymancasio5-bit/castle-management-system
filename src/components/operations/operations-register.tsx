"use client";

import { hasPage, pageRole } from "@/lib/page-access";

import { useState } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import {
  faArrowUpRightFromSquare, faChevronLeft, faChevronRight, faFileCircleCheck,
  faListCheck, faMagnifyingGlass, faPen, faPlus, faRotateLeft, faShieldHalved,
} from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "../castle-context";
import { LiquidSwitch } from "../ui/liquid-switch";
import { Avatar } from "../work/elements";
import { TaskForm } from "../work/task-form";
import { projectLabels } from "../work/work-logic";
import { statuses, type Mistake, type Project, type Task } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { plural, prettyDate } from "./metrics";
import { Empty } from "./presentation";
import { MistakeForm } from "./mistake-form";
import { TaskRegister } from "./task-register";
import { registerOrder, shortId, visibleMistakes } from "./register-data";
import styles from "./register.module.css";

const pageSize = 18;
const initialFilters = { search: "", member: "", status: "" };

export function OperationsRegister({ tasks, projects }: { tasks: Task[]; projects: Project[] }) {
  const { employee, workspace } = useCastle();
  const canWork = hasPage(employee, "work");
  const canProjects = hasPage(employee, "projects");
  const [showMistakes, setQuality] = useState(false);
  const quality = canProjects && (showMistakes || !canWork);
  const role = pageRole(employee, quality ? "dashboard" : "work");
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<{ id?: string }>();
  const people = new Map(workspace.employees.map(person => [person.id, person]));
  const names = projectLabels(projects);
  const mistakes = visibleMistakes(workspace.mistakes, projects, employee);

  const ids = new Set(quality ? mistakes.map(item => item.memberId) : tasks.map(task => task.assigneeId));
  const members = workspace.employees.filter(p => ids.has(p.id) && isActiveMember(p));
  const selectedMember = members.some(p => p.id === filters.member) ? filters.member : "";
  const query = filters.search.trim().toLowerCase();
  function matches(memberId: string, status: string, fields: (string | undefined)[]) {
    return (!selectedMember || selectedMember === memberId) && (!filters.status || filters.status === status) &&
      (!query || [people.get(memberId)?.name, status, ...fields].join(" ").toLowerCase().includes(query));
  }
  const taskRows = quality ? [] : tasks.filter(task => matches(task.assigneeId, task.status, [
    task.id, task.title, task.description, task.priority, names.get(task.projectId),
  ])).sort(registerOrder);
  const issues = quality ? mistakes.filter(item => matches(item.memberId, item.status, [
    item.id, item.detail, item.severity, names.get(item.projectId), item.repeat ? "repeat" : "",
  ])).sort((a, b) => b.dateFound.localeCompare(a.dateFound) || b.createdAt.localeCompare(a.createdAt)) : [];
  const count = quality ? issues.length : taskRows.length;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;
  const filtering = Boolean(filters.search || selectedMember || filters.status);
  const editedTask = tasks.find(task => task.id === editing?.id);
  const editedMistake = mistakes.find(item => item.id === editing?.id);

  function filter(change: Partial<typeof initialFilters>) {
    setFilters({ ...filters, ...change });
    setPage(1);
  }
  function switchView(next: boolean) {
    if (next === quality) return;
    setQuality(next);
    filter(initialFilters);
  }

  const pager = pages > 1 && <div className={styles.pager}>
    <button className={styles.icon} aria-label="Previous page" disabled={current === 1} onClick={() => setPage(current - 1)}><Icon icon={faChevronLeft}/></button>
    <span aria-live="polite">Page {current} of {pages}</span>
    <button className={styles.icon} aria-label="Next page" disabled={current === pages} onClick={() => setPage(current + 1)}><Icon icon={faChevronRight}/></button>
  </div>;

  return <section id="property-operations" className={styles.register} aria-label="Property operations" tabIndex={-1}>
    <header className={styles.heading}>
      <div>
        <h2>Property operations</h2>
        <p>{plural(tasks.length, "task")} <span>·</span> {tasks.filter(t => t.status !== "Done").length} open <span>·</span> {plural(mistakes.length, "mistake")}</p>
      </div>
      {canWork && canProjects && <LiquidSwitch className={`ops-segment ${styles.views}`} aria-label="Operations views">
        <button aria-pressed={!quality} onClick={() => switchView(false)}><Icon icon={faListCheck}/>Task Register</button>
        <button aria-pressed={quality} onClick={() => switchView(true)}><Icon icon={faShieldHalved}/>Mistake Board</button>
      </LiquidSwitch>}
      {(!quality || projects.length > 0) && <button className="ops-btn ops-primary" onClick={() => setEditing({})}><Icon icon={faPlus}/>{quality ? "Log mistake" : "Add task"}</button>}
    </header>
    <div className={styles.filters}>
      <label className={styles.search}>
        <Icon icon={faMagnifyingGlass}/>
        <input type="search" aria-label={quality ? "Search mistakes" : "Search task register"} value={filters.search}
          placeholder={quality ? "Search by cause, name or ID" : "Search by task, name or ID"} onChange={e => filter({ search: e.target.value })}/>
      </label>
      {role !== "Employee" && <select aria-label="Filter by member" value={selectedMember} onChange={e => filter({ member: e.target.value })}>
        <option value="">All members</option>
        {members.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>}
      <select aria-label="Filter by status" value={filters.status} onChange={e => filter({ status: e.target.value })}>
        <option value="">All statuses</option>
        {(quality ? ["Open", "Resolved"] : statuses).map(status => <option key={status}>{status}</option>)}
      </select>
      {filtering && <button className="ops-inline" onClick={() => filter(initialFilters)}><Icon icon={faRotateLeft}/>Reset filters</button>}
      <span aria-live="polite">{filtering && <>{count} of {quality ? plural(mistakes.length, "record") : plural(tasks.length, "task")}</>}</span>
    </div>
    {quality ? <section className={`ops-card ${styles.quality}`} aria-label="Quality and mistakes">
      <div className={styles.sectionTitle}>
        <h3>Quality &amp; Mistake Board <span>{issues.length}</span></h3>{pager}
      </div>
      {!issues.length && <Empty>{filtering ? "No mistakes match these filters." : projects.length ?
        "No mistakes logged yet. Log a mistake to track its cause and resolution." : "Join a project to log mistakes."}</Empty>}
      {issues.slice(start, start + pageSize).map(item =>
        <MistakeRow key={item.id} item={item} project={names.get(item.projectId)} onEdit={() => setEditing({ id: item.id })}/>)}
    </section> :
      <TaskRegister tasks={tasks} filtered={taskRows} rows={taskRows.slice(start, start + pageSize)}
        projects={names} pager={pager} member={selectedMember} onMember={member => filter({ member })}
        onEdit={id => setEditing({ id })} filtering={filtering}/>}
    {editing && quality && (!editing.id || editedMistake) && <MistakeForm mistake={editedMistake} onClose={() => setEditing(undefined)}/>}
    {canWork && editing && !quality && (!editing.id || editedTask) && <TaskForm task={editedTask} onClose={() => setEditing(undefined)}/>}
  </section>;
}

function MistakeRow({ item, project, onEdit }: { item: Mistake; project?: string; onEdit: () => void }) {
  const { workspace } = useCastle();
  const member = workspace.employees.find(person => person.id === item.memberId);
  return <article className={styles.issue}>
    <div>
      <div className={styles.meta}>
        <span className={styles.person}><Avatar person={member}/>{member?.name}</span>
        <span className={styles.badge} data-tone={item.severity}>{item.severity} severity</span>
        {item.repeat && <span className={styles.badge} data-tone="High">Repeat issue</span>}
        <span className={styles.badge} data-tone={item.status}>{item.status}</span>
      </div>
      <p>{item.detail}</p>
      <small><span title={item.id}>#{shortId(item.id)}</span> · Found {prettyDate(item.dateFound)} · {project}</small>
    </div>
    <div className={styles.actions}>
      {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer"><Icon icon={faArrowUpRightFromSquare}/>Link</a>}
      {item.evidenceLink && <a href={item.evidenceLink} target="_blank" rel="noopener noreferrer"><Icon icon={faFileCircleCheck}/>Evidence</a>}
      <button className={styles.icon} aria-label="Edit mistake" title="Edit mistake" onClick={onEdit}><Icon icon={faPen}/></button>
    </div>
  </article>;
}
