"use client";

import { pageRole } from "@/lib/page-access";

import { useState, type CSSProperties, type DragEvent } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import {
  faAngleLeft, faAngleRight, faCalendarDays, faCheck, faClock,
  faFlag, faGripVertical, faList, faPlus, faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "../castle-context";
import { Avatar } from "../work/elements";
import { localDay, projectLabels, taskStatuses } from "../work/work-logic";
import { statusColor as colors, type BoardColumn, type BoardKind, type BoardRow, type Edit, type ViewMode } from "./types";
import styles from "./alternate-views.module.css";

interface ViewProps {
  view: Exclude<ViewMode, "Main table">;
  rows: BoardRow[];
  columns?: BoardColumn[];
  kind: BoardKind;
  onOpen: (id: string) => void;
  onEdit: Edit;
  onCreate: (defaults?: Record<string, string>) => void;
  canCreate: boolean;
}

const tone = (status: string) => ({ "--stage": colors[status] } as CSSProperties);
const dayMs = 86400000;
const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / dayMs;
const iso = (n: number) => new Date(n * dayMs).toISOString().slice(0, 10);
const shortDate = new Intl.DateTimeFormat("en-US", { month:"short", day:"numeric", timeZone:"UTC" });
const dateLabel = (day: string) => day ? shortDate.format(new Date(day)) : "No date";
const overdue = (row: BoardRow) => row.values.status !== "Done" && row.values.date && row.values.date < localDay();

export function AlternateViews(props: ViewProps) {
  return <section className={styles.view} aria-label={props.view + " view"} key={props.view}>
    {props.view === "Kanban" && <Kanban {...props}/>}
    {props.view === "Calendar" && <Calendar {...props}/>}
    {props.view === "Timeline" && <Timeline {...props}/>}
    {props.view === "Dashboard" && <Dashboard {...props}/>}
  </section>;
}

function useRowDrag(rows: BoardRow[], field: string, onEdit: ViewProps["onEdit"]) {
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const moving = rows.find(row => row.id === source && row.editable);
  function clear() {
    setSource("");
    setTarget("");
  }
  function drag(row: BoardRow, allowed = true) {
    return {
      draggable: row.editable && allowed,
      onDragStart(event: DragEvent) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", row.name);
        setSource(row.id);
      },
      onDragEnd: clear,
    };
  }
  function drop(value: string, allowed = true) {
    const valid = moving && moving.values[field] !== value && allowed;
    return {
      "data-over": Boolean(valid && target === value),
      onDragOver(event: DragEvent) {
        if (!valid) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setTarget(value);
      },
      onDragLeave(event: DragEvent) {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setTarget("");
      },
      onDrop(event: DragEvent) {
        if (!valid) return;
        event.preventDefault();
        clear();
        void onEdit(moving.id, field, value);
      },
    };
  }
  return { drag, drop };
}

function Kanban({rows, kind, onOpen, onEdit, onCreate, canCreate}: ViewProps) {
  const { workspace, employee } = useCastle();
  const role = pageRole(employee, kind === "tasks" ? "work" : "projects");
  const projects = projectLabels(workspace.projects);
  const { drag, drop } = useRowDrag(rows, "status", onEdit);
  const allowed = (next: string) => role !== "Employee" || !["Done","In Review"].includes(next);
  return <div className={styles.lanes}>
    {taskStatuses.map(status => {
      const members = rows.filter(row => row.values.status === status);
      const locked = status === "In Review" && role === "Employee";
      return <section key={status} aria-label={status} className={styles.lane} style={tone(status)} {...drop(status, allowed(status))}>
        <h3><i/>{status}<span>{members.length}</span></h3>
        {members.map(row => {
          const {person, date, priority, effort, progress} = row.values;
          const assigned = workspace.employees.find(p => p.id === person);
          const subtitle = row.task && projects.get(row.task.projectId);
          return <article key={row.id} className={styles.card} {...drag(row, !locked)}>
            <button className={styles.cardTitle} onClick={() => onOpen(row.id)}>
              {row.editable && !locked && <Icon icon={faGripVertical}/>}
              <span>{row.name}{subtitle && <small>{subtitle}</small>}</span>
            </button>
            <div className={styles.facts}>
              <span data-priority={priority}><Icon icon={faFlag}/> {priority}</span>
              <time className={overdue(row) ? styles.late : ""} dateTime={date}><Icon icon={faCalendarDays}/> {dateLabel(date)}</time>
              {effort && <span><Icon icon={faClock}/> {effort}h</span>}
            </div>
            <div className={styles.track} title={progress + "% complete"}>
              <div style={{width: progress + "%"}}/>
            </div>
            <div className={styles.cardFoot}>
              <Avatar person={assigned}/><span title={assigned?.name}>{assigned?.name ?? "Unassigned"}</span>
              <select aria-label={"Status of " + row.name} value={status} disabled={!row.editable || locked}
                onChange={event => void onEdit(row.id,"status",event.target.value)}>
                {taskStatuses.filter(option => option === status || allowed(option)).map(option => <option key={option}>{option}</option>)}
              </select>
            </div>
          </article>;
        })}
        {canCreate && allowed(status) && <button className={styles.addCard} onClick={() => onCreate({status})}
          aria-label={"Add " + kind.slice(0,-1) + " in " + status}><Icon icon={faPlus}/> Add {kind.slice(0,-1)}</button>}
      </section>;
    })}
  </div>;
}

const weekdays = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
function monthStart(rows: BoardRow[], field: string) {
  const today = dayNumber(localDay());
  let nearest = today;
  let distance = Infinity;
  for (const row of rows) {
    const due = dayNumber(row.values[field]?.split("/").at(-1) ?? "");
    if (Math.abs(today - due) < distance) {
      nearest = due;
      distance = Math.abs(today - due);
    }
  }
  return iso(nearest).slice(0,7);
}

function MonthNavigation({month, change}: {month: string; change: (month: string) => void}) {
  function shift(offset: number) {
    const date = new Date(month + "-01");
    date.setUTCMonth(date.getUTCMonth() + offset);
    change(date.toISOString().slice(0,7));
  }
  return <div className={styles.month}>
    <button onClick={() => change(localDay().slice(0,7))}>Today</button>
    <button onClick={() => shift(-1)} aria-label="Previous month"><Icon icon={faAngleLeft}/></button>
    <input aria-label="Displayed month" type="month" value={month}
      onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) change(e.target.value); }}/>
    <button onClick={() => shift(1)} aria-label="Next month"><Icon icon={faAngleRight}/></button>
  </div>;
}

function EventDate({row, field, onEdit}: {row: BoardRow; field: string; onEdit: ViewProps["onEdit"]}) {
  const date = row.values[field] ?? "";
  if (!row.editable) return <span>{dateLabel(date)}</span>;
  return <input type="date" key={date} aria-label={"Date of " + row.name}
    defaultValue={date} onBlur={e => {
      const next = e.target.value;
      e.target.value = date;
      if ((next || field !== "date") && next !== date) void onEdit(row.id,field,next);
    }} onKeyDown={e => {
      if (e.key === "Escape") e.currentTarget.value = date;
      if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
    }}/>;
}

function Calendar({rows, columns, kind, onEdit, onOpen, onCreate, canCreate}: ViewProps) {
  const [field,setField] = useState("date");
  const [agenda,setAgenda] = useState(false);
  const [month,setMonth] = useState(() => monthStart(rows,field));
  const {drag,drop} = useRowDrag(rows, field, onEdit);
  const days = new Map<string,BoardRow[]>();
  for (const row of rows) {
    const day = row.values[field];
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(row);
  }
  const first = new Date(month + "-01");
  const offset = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth()+1, 0)).getUTCDate();
  const length = Math.ceil((count + offset) / 7) * 7;
  const today = localDay();
  const dates = columns?.filter(c => c.type === "date" && c.id !== "date") ?? [];
  const scheduled = rows.filter(r => r.values[field]?.startsWith(month)).sort((a,b) => a.values[field].localeCompare(b.values[field]));
  const unscheduled = rows.filter(r => !r.values[field]);
  const eventRow = (row: BoardRow) => <div className={styles.item} key={row.id} style={tone(row.values.status)}>
    <button onClick={() => onOpen(row.id)}><i/>{row.name}</button>
    <EventDate field={field} row={row} onEdit={onEdit}/>
  </div>;
  return <>
    <div className={styles.controls}>
      <MonthNavigation month={month} change={setMonth}/>
      {dates.length > 0 && <select aria-label="Calendar date column" value={field} onChange={event => {
        setField(event.target.value);
        setMonth(monthStart(rows,event.target.value));
      }}>
        <option value="date">{kind === "tasks" ? "Due date" : "Target date"}</option>
        {dates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>}
      <button onClick={() => setAgenda(!agenda)}><Icon icon={agenda ? faCalendarDays : faList}/> {agenda ? "Month" : "Agenda"}</button>
    </div>
    {agenda ? <div className={styles.panel}>
      {scheduled.length ? scheduled.map(eventRow) : <p>No {kind} scheduled this month.</p>}
    </div> : <div className={styles.calendarWrap}>
      <div className={styles.calendar}>
        {weekdays.map(day => <h3 key={day}>{day}</h3>)}
        {Array.from({length},(_,i) => {
          const date = iso(first.getTime()/dayMs - offset + i);
          return <div className={styles.day} key={date} data-date={date} data-outside={!date.startsWith(month)}
            {...drop(date)}>
            <div>
              <time dateTime={date} aria-current={today === date ? "date" : undefined}>{Number(date.slice(-2))}</time>
              {canCreate && field === "date" && <button aria-label={"Add " + kind.slice(0,-1) + " on " + date}
                onClick={() => onCreate({date})}><Icon icon={faPlus}/></button>}
            </div>
            {days.get(date)?.map(row => <button key={row.id} className={styles.event} style={tone(row.values.status)}
              onClick={() => onOpen(row.id)} title={row.name + " · " + row.values.status} {...drag(row)}>
              {row.name}
            </button>)}
          </div>;
        })}
      </div>
    </div>}
    {unscheduled.length > 0 && <div className={styles.panel}>
      <h3>Unscheduled · {unscheduled.length}</h3>
      {unscheduled.map(eventRow)}
    </div>}
  </>;
}

function Timeline({rows, columns, kind, onOpen, onEdit}: ViewProps) {
  const [field,setField] = useState("date");
  const [month,setMonth] = useState(() => monthStart(rows,"date"));
  const [fit,setFit] = useState(true);
  const custom = columns?.filter(c => c.type === "timeline") ?? [];
  const today = dayNumber(localDay());
  const intervals = rows.map(row => {
    const [from,to] = field === "date"
      ? [row.createdAt ? localDay(new Date(row.createdAt)) : "", row.values.date]
      : (row.values[field] || "").split("/");
    const end = dayNumber(to);
    const start = from ? Math.min(dayNumber(from),end) : end;
    return {row,start,end};
  });
  const scheduled = intervals.filter(({start,end}) => Number.isFinite(start) && Number.isFinite(end));
  const first = new Date(month + "-01");
  const start = fit && scheduled.length ? Math.min(...scheduled.map(t => t.start)) - 1 : first.getTime()/dayMs;
  const end = fit && scheduled.length ? Math.max(...scheduled.map(t => t.end)) + 1
    : Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0) / dayMs;
  const span = end - start + 1;
  const ticks = Math.min(12,span);
  const position = (day: number) => (day - start) * 100 / span + "%";
  return <>
    <div className={styles.controls}>
      {!fit && <MonthNavigation month={month} change={setMonth}/>}
      <button onClick={() => setFit(!fit)}>{fit ? "View by month" : "Fit all dates"}</button>
      {custom.length > 0 && <select aria-label="Timeline column" value={field} onChange={e => {
        setField(e.target.value);
        setFit(true);
        setMonth(monthStart(rows,e.target.value));
      }}>
        <option value="date">Created to {kind === "tasks" ? "due" : "target"} date</option>
        {custom.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>}
      {fit && scheduled.length > 0 && <span>{iso(start+1)} – {iso(end-1)}</span>}
    </div>
    <div className={styles.timeline}>
      <div style={{"--tick": 100 / ticks + "%"} as CSSProperties}>
        <div className={styles.timeRow}>
          <strong>{kind === "tasks" ? "Task" : "Project"}</strong>
          <div className={styles.scale}>
            {Array.from({length:ticks},(_,i) => <span key={i}>{dateLabel(iso(start + Math.floor(span*i/ticks)))}</span>)}
          </div>
        </div>
        {intervals.map(({row,start: from,end: to}) => {
          const valid = Number.isFinite(from) && Number.isFinite(to);
          const inRange = valid && to >= start && from <= end;
          const label = valid ? dateLabel(iso(from)) + " – " + dateLabel(iso(to)) : "Unscheduled";
          return <div key={row.id} className={styles.timeRow} style={tone(row.values.status)}>
            <div>
              <button onClick={() => onOpen(row.id)} title={row.name}>{row.name}</button>
              {field === "date" ? <EventDate field={field} row={row} onEdit={onEdit}/> : <small>{label}</small>}
            </div>
            <div className={styles.period}>
              {today >= start && today <= end && <i style={{left:position(today + 0.5)}}/>}
              {inRange ? <button title={row.name + " · " + label + " · " + row.values.status}
                aria-label={row.name + " · " + label} onClick={() => onOpen(row.id)} style={{
                  left:position(Math.max(from,start)), width: (Math.min(to,end) - Math.max(from,start)+1) * 100 / span + "%",
                }}>{label}</button> :
                <span>{valid ? "Outside this month" : "Unscheduled"}</span>}
            </div>
          </div>;
        })}
        {!intervals.length && <p>No {kind} to show.</p>}
      </div>
    </div>
  </>;
}

function Dashboard({rows,kind,onOpen}: ViewProps) {
  const { workspace } = useCastle();
  const [filter,setFilter] = useState("All");
  const statuses = taskStatuses.map(label => ({
    label, items: rows.filter(row => row.values.status === label),
  }));
  const metrics = [
    {label:"All", items:rows},
    {label:"Open", items:rows.filter(row => row.values.status !== "Done")},
    {label:"Overdue", items:rows.filter(overdue)},
    {label:"Completed", items:rows.filter(row => row.values.status === "Done")},
  ];
  const owners = new Map<string,BoardRow[]>();
  for (const row of rows) {
    const id = row.values.person;
    if (!owners.has(id)) owners.set(id,[]);
    owners.get(id)!.push(row);
  }
  const workload = Array.from(owners,([id,items]) => ({
    label:"person-" + id, items, person:workspace.employees.find(p => p.id === id),
  })).sort((a,b) => b.items.length - a.items.length);
  const total = rows.length;
  const percent = (count: number) => total ? count * 100 / total : 0;
  const gradient = statuses.map(({label,items},i) => {
    const before = statuses.slice(0,i).reduce((sum,s) => sum+s.items.length,0);
    return colors[label] + " " + percent(before) + "% " + percent(before+items.length) + "%";
  });
  const selected = [...metrics,...statuses,...workload].find(s => s.label === filter) ?? metrics[0];
  const choose = (label: string) => setFilter(filter === label ? "All" : label);
  return <div className={styles.dashboard}>
    <div className={styles.metrics}>
      {metrics.map(metric => <button key={metric.label} onClick={() => choose(metric.label)} aria-pressed={selected.label === metric.label}>
        <span>{metric.label} {kind}</span><strong>{metric.items.length}</strong>
      </button>)}
    </div>
    <section className={styles.panel}>
      <h3>Status breakdown</h3>
      <div className={styles.breakdown}>
        <div className={styles.donut} style={{background: total ? "conic-gradient(" + gradient.join(",") + ")" : undefined}}>
          <div><strong>{Math.round(percent(metrics[3].items.length))}%</strong>done</div>
        </div>
        <div>
          {statuses.map(({label,items}) => <button key={label} style={tone(label)} onClick={() => choose(label)} aria-pressed={selected.label === label}>
            <i/>{label}<span>{items.length}</span>
          </button>)}
        </div>
      </div>
    </section>
    <section className={styles.panel}>
      <h3>{kind === "tasks" ? "Tasks by assignee" : "Projects by owner"}</h3>
      {!workload.length && <p>No assignments to show.</p>}
      {workload.map(({label,items,person}) => <button className={styles.owner} key={label}
        onClick={() => choose(label)} aria-pressed={selected.label === label}>
        <Avatar person={person}/><span>{person?.name ?? "Unassigned"}</span>
        <span className={styles.track}>
          {taskStatuses.map(status => <span key={status} style={{
            background:colors[status],
            width:items.filter(row => row.values.status === status).length * 100 / workload[0].items.length + "%",
          }}/>)}
        </span>
        <strong>{items.length}</strong>
      </button>)}
    </section>
    <section className={styles.panel}>
      <h3>
        {workload.find(s => s.label === selected.label)?.person?.name ?? selected.label} · {selected.items.length}
        {selected.label !== "All" && <button onClick={() => setFilter("All")}><Icon icon={faXmark}/> Clear</button>}
      </h3>
      {selected.items.length ? selected.items.map(row => <button key={row.id} className={styles.summaryRow}
        onClick={() => onOpen(row.id)} style={tone(row.values.status)}>
        <span>{row.name}</span>
        <small>{workspace.employees.find(p => p.id === row.values.person)?.name}</small>
        <span><i/>{row.values.status}</span>
        <time dateTime={row.values.date} className={overdue(row) ? styles.late : ""}>
          {row.values.status === "Done" && <Icon icon={faCheck}/>} {dateLabel(row.values.date)}
        </time>
      </button>) : <p>No matching {kind}.</p>}
    </section>
  </div>;
}
