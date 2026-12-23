"use client";

import { useMemo, useState, type CSSProperties, type DragEvent } from "react";
import {
  ArrowRightLeft, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, CornerDownRight,
  GripVertical, Layers, MessageCircle, Plus,
} from "lucide-react";
import type { BoardColumn, StandaloneBoard, StandaloneRow } from "@/lib/domain";
import { localDay } from "@/lib/local-day";
import { readList } from "@/lib/workspace-lists";
import { useCastle } from "../castle-context";
import { labelColor } from "./types";
import { Modal } from "./ui";
import styles from "./imported-views.module.css";

interface ViewProps {
  view: "kanban" | "calendar";
  board: StandaloneBoard;
  rows: StandaloneRow[];
  columns: BoardColumn[];
  onOpen: (rowId: string) => void;
  onUpdates: (rowId: string) => void;
  onAdd: (groupId?: string, defaults?: Record<string, string>) => void;
}

type Lane = {id: string; name: string; color: string};
const tint = (color: string) => ({ "--tone": color } as CSSProperties);
const valueOf = (row: StandaloneRow, field: string) => field ? row.cells[field] ?? "" : row.groupId ?? "";
const shortDate = new Intl.DateTimeFormat("en", {month: "short", day: "numeric", year: "numeric", timeZone: "UTC"});
const dayLabel = new Intl.DateTimeFormat("en", {weekday: "long", month: "short", day: "numeric", year: "numeric", timeZone: "UTC"});

function display(column: BoardColumn, value: string) {
  if (column.type === "date") return shortDate.format(new Date(value));
  if (column.type === "checkbox") return value === "true" ? "Yes" : "No";
  if (column.type === "tags") return readList(value).join(", ");
  if (column.type === "link") {
    const [url, label] = readList(value);
    return label || url;
  }
  return value;
}

function lanesFor(board: StandaloneBoard, column?: BoardColumn): Lane[] {
  const lanes = column ? (column.options ?? []).map(id => ({
    id, name: id, color: labelColor(column, id),
  })) : board.groups;
  return [...lanes, {id: "", name: column ? "No Label" : "Ungrouped", color: "#8b96aa"}];
}

// Both views refer to the same board cells. The selected field belongs to the personal view.
export function ImportedViews({preferred, choose, ...props}: ViewProps & {
  preferred?: string; choose: (id:string)=>void;
}) {
  const {board, view} = props;
  const calendar = view === "calendar";
  const options = board.columns.filter(c => c.type === (calendar ? "date" : "label"));
  const column = !calendar && preferred === "" ? undefined : options.find(c => c.id === preferred) ?? options[0];
  if (calendar && !column) return <section className={styles.empty} aria-label="Calendar">
    <CalendarDays size={32}/>
    <h2>No Date Columns</h2>
    <p>Add a date column in Main Table to schedule these items.</p>
  </section>;
  const picker = <label className={styles.picker}>
    {calendar ? <CalendarDays size={15}/> : <Layers size={15}/>}
    {calendar ? "Date Column" : "Stack By"}
    <select value={column?.id ?? ""} onChange={event => choose(event.target.value)}>
      {!calendar && <option value="">Original Groups</option>}
      {options.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  </label>;
  return <BoardView {...props} key={column?.id ?? ""} column={column} picker={picker}/>;
}

type ViewConfig = ViewProps & {column?: BoardColumn; picker: React.ReactNode};

function BoardView({board, rows, view, column, picker, ...actions}: ViewConfig) {
  const {mutate} = useCastle();
  const calendar = view === "calendar";
  const field = column?.id ?? "";
  const [moving, setMoving] = useState<{id: string; destination?: string}>();
  const [dragging, setDragging] = useState<string>();
  const [over, setOver] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = moving && rows.find(r => r.id === moving.id);
  const lanes = useMemo(() => calendar ? [] : lanesFor(board, column), [board, calendar, column]);
  const buckets = useMemo(() => {
    const grouped = new Map<string, StandaloneRow[]>();
    for (const row of rows) {
      const key = valueOf(row, field);
      const list = grouped.get(key);
      if (list) list.push(row);
      else grouped.set(key, [row]);
    }
    return grouped;
  }, [rows, field]);
  function finishDrag() {
    setDragging(undefined);
    setOver(undefined);
  }
  async function move(rowId: string, value: string) {
    const row = rows.find(item => item.id === rowId);
    if (busy || !row || valueOf(row, field) === value) return;
    setBusy(true);
    setError("");
    try {
      if (field) {
        await mutate({type: "editBoardItem", boardId: board.id, rowId, columnId: field, value, expectedValue:row.cells[field] ?? ""},
          calendar ? (value ? "Item scheduled" : "Date cleared") : "Label updated");
      } else {
        await mutate({type: "changeBoard", boardId: board.id, revision: board.revision ?? 0,
          action: {kind: "moveItems", rowIds: [rowId], groupId: value || undefined}}, "Item moved");
      }
      setMoving(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not move the item.");
    } finally { setBusy(false); }
  }
  function drag(row: StandaloneRow) {
    return {
      draggable: !busy, "data-dragging": row.id === dragging,
      onDragStart(event: DragEvent) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-castle-item", row.id);
        setDragging(row.id);
      },
      onDragEnd: finishDrag,
    };
  }
  function drop(id: string) {
    return {
      "data-over": over === id,
      onDragOver(event: DragEvent) {
        if (!dragging) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(id);
      },
      onDragLeave(event: DragEvent) {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(undefined);
      },
      onDrop(event: DragEvent) {
        if (!dragging) return;
        event.preventDefault();
        finishDrag();
        const row = rows.find(item => item.id === dragging);
        if (!field && row?.parentId && valueOf(row, field) !== id) {
          setError("");
          setMoving({id: dragging, destination: id});
        } else void move(dragging, id);
      },
    };
  }
  const controls = {
    ...actions, drag, drop, buckets, field, picker,
    add: (id: string) => field ? actions.onAdd(undefined, {[field]: id}) : actions.onAdd(id),
    edit: (id: string) => { setMoving({id}); setError(""); },
  };
  return <section className={styles.view} aria-label={calendar ? "Calendar" : "Kanban"} aria-busy={busy}>
    {calendar ? <Calendar {...controls} groups={board.groups}/> : <Kanban {...controls} lanes={lanes}/>}
    {current && <Modal title={calendar ? "Reschedule Item" : "Move Item"} busy={busy} onClose={() => setMoving(undefined)}>
      <form className="bd-form" onSubmit={event => {
        event.preventDefault();
        const value = String(new FormData(event.currentTarget).get("destination") ?? "");
        if (valueOf(current, field) === value) setMoving(undefined);
        else void move(current.id, value);
      }}>
        <strong className={styles.title}>{current.cells.name}</strong>
        {!field && current.parentId && <p>Moving this subitem to another group makes it a separate item.</p>}
        {calendar
          ? <label>Date<input autoFocus name="destination" type="date" defaultValue={valueOf(current, field)}/></label>
          : <label>Move To<select autoFocus name="destination" defaultValue={moving?.destination ?? valueOf(current, field)}>
            {lanes.map(lane => <option value={lane.id} key={lane.id}>{lane.name}</option>)}
          </select></label>}
        {error && <p role="alert">{error}</p>}
        <footer>
          {calendar && valueOf(current, field) && <button className={styles.clear} disabled={busy}
            type="button" onClick={() => void move(current.id, "")}>Clear Date</button>}
          <button type="button" disabled={busy} onClick={() => setMoving(undefined)}>Cancel</button>
          <button disabled={busy} className="bd-primary">{calendar ? "Save" : "Move"}</button>
        </footer>
      </form>
    </Modal>}
  </section>;
}

interface Controls extends Pick<ViewProps, "onOpen" | "onUpdates" | "columns"> {
  field: string;
  buckets: Map<string, StandaloneRow[]>;
  picker: React.ReactNode;
  edit: (id: string) => void;
  add: (id: string) => void;
  drag: (row: StandaloneRow) => React.HTMLAttributes<HTMLElement>;
  drop: (id: string) => React.HTMLAttributes<HTMLElement>;
}

const pageSize = 24;

function Kanban({lanes, ...controls}: Controls & {lanes: Lane[]}) {
  const [count, setCount] = useState(12);
  const {columns, field, picker, buckets, drop, add} = controls;
  const details = columns.filter(c => c.id !== "name" && c.id !== field).slice(0, 4);
  return <>
    <div className={styles.bar}>{picker}<small>Drag cards between columns or use Move.</small></div>
    <div className={styles.lanes}>
      {lanes.slice(0, count).map(lane => {
        const cards = buckets.get(lane.id) ?? [];
        return <section key={lane.id} className={styles.lane} style={tint(lane.color)}
          aria-label={lane.name} {...drop(lane.id)}>
          <header>
            <h3 title={lane.name}>{lane.name}</h3><span>{cards.length}</span>
            <button aria-label={"Add Item in " + lane.name} onClick={() => add(lane.id)}><Plus size={17}/></button>
          </header>
          <CardList {...controls} rows={cards} details={details}/>
        </section>;
      })}
      {count < lanes.length && <button className={styles.more} onClick={() => setCount(count + 12)}>Show More Columns</button>}
    </div>
  </>;
}

function CardList({rows, details, onOpen, onUpdates, drag, edit}: Controls & {
  rows: StandaloneRow[]; details: BoardColumn[];
}) {
  const [count, setCount] = useState(pageSize);
  return <div className={styles.cards}>
    {!rows.length && <p>Drop items here</p>}
    {rows.slice(0, count).map(row => {
      const name = row.cells.name;
      return <article key={row.id} className={styles.card} {...drag(row)}>
        <button className={styles.open} onClick={() => onOpen(row.id)} title={name}>
          {row.parentId ? <CornerDownRight size={15} aria-label="Subitem"/> : <GripVertical size={15}/>}<span>{name}</span>
        </button>
        {details.some(c => row.cells[c.id]) && <dl>
          {details.map(c => {
            const raw = row.cells[c.id];
            if (!raw) return null;
            const text = display(c, raw);
            return <div key={c.id}><dt title={c.name}>{c.name}</dt>
              <dd title={text}>{c.type === "label" && <i style={tint(labelColor(c, raw))}/>}{text}</dd>
            </div>;
          })}
        </dl>}
        <footer>
          <button aria-label={"Updates for " + name} onClick={() => onUpdates(row.id)}>
            <MessageCircle size={14}/>{row.updates?.length ?? 0}
          </button>
          <button aria-label={"Move " + name} onClick={() => edit(row.id)}><ArrowRightLeft size={14}/>Move</button>
        </footer>
      </article>;
    })}
    {rows.length > count && <button className={styles.more} onClick={() => setCount(count + pageSize)}>Show More Items</button>}
  </div>;
}

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const toMonth = (date: Date) => date.toISOString().slice(0, 7);
function shiftMonth(month: string, offset: number) {
  const start = new Date(month + "-01");
  start.setUTCMonth(start.getUTCMonth() + offset);
  return toMonth(start);
}

function nearestMonth(buckets: Controls["buckets"], today: string) {
  if ([...buckets.keys()].some(day => day.startsWith(today.slice(0, 7)))) return today.slice(0, 7);
  let nearest = today;
  let best = Infinity;
  for (const day of buckets.keys()) {
    if (!day) continue;
    const distance = Math.abs(Date.parse(day) - Date.parse(today));
    if (distance < best) {
      nearest = day;
      best = distance;
    }
  }
  return nearest.slice(0, 7);
}

function monthDays(month: string) {
  // Work with calendar dates in UTC so local daylight-saving changes never skip a day.
  const date = new Date(month + "-01");
  const leading = (date.getUTCDay() + 6) % 7;
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  const size = Math.ceil((leading + date.getUTCDate()) / 7) * 7;
  date.setUTCDate(1 - leading);
  return Array.from({length: size}, () => {
    const iso = date.toISOString().split("T")[0];
    date.setUTCDate(date.getUTCDate() + 1);
    return iso;
  });
}

function Calendar({groups, ...controls}: Controls & {groups: StandaloneBoard["groups"]}) {
  const {buckets, drop, drag, add, picker, onOpen, onUpdates, edit} = controls;
  const today = localDay();
  const [month, setMonth] = useState(() => nearestMonth(buckets, today));
  const [selected, setSelected] = useState<string>();
  const [count, setCount] = useState(pageSize);
  const [limit, setLimit] = useState(pageSize);
  const unscheduled = buckets.get("") ?? [];
  const colors = new Map(groups.map(g => [g.id, g.color]));
  const days = monthDays(month);
  const events = selected ? buckets.get(selected) ?? [] : [];
  function showDay(day: string) {
    setSelected(day);
    setLimit(pageSize);
  }
  function event(row: StandaloneRow, detailed = false) {
    const name = row.cells.name;
    return <div key={row.id} className={styles.event} style={tint(colors.get(row.groupId ?? "") ?? "var(--bd-accent)")}
      {...(selected ? {} : drag(row))}>
      <button title={name} onClick={() => {setSelected(undefined); onOpen(row.id);}}>{name}</button>
      {detailed && <button aria-label={"Updates for " + name} onClick={() => {setSelected(undefined); onUpdates(row.id);}}>
        <MessageCircle size={14}/>
      </button>}
      <button aria-label={"Reschedule " + name} title="Reschedule Item"
        onClick={() => {setSelected(undefined); edit(row.id);}}><CalendarDays size={14}/></button>
    </div>;
  }
  return <>
    <div className={styles.bar}>
      {picker}
      <div className={styles.month}>
        <button onClick={() => setMonth(today.slice(0, 7))}>Today</button>
        <button aria-label="Previous Month" disabled={month <= "0001-01"} onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={16}/></button>
        <input type="month" aria-label="Displayed Month" min="0001-01" max="9999-12" value={month}
          onChange={e => {if (e.target.validity.valid && e.target.value) setMonth(e.target.value);}}/>
        <button aria-label="Next Month" disabled={month >= "9999-12"} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={16}/></button>
      </div>
    </div>
    <div className={styles.calendar}>
      <div className={styles.grid}>
        {weekdays.map(day => <div className={styles.weekday} key={day}>{day}</div>)}
        {days.map(day => {
          if (day.length !== 10) return <div key={day} className={styles.day}/>;
          const items = buckets.get(day) ?? [];
          const label = dayLabel.format(new Date(day));
          return <section key={day} data-outside={!day.startsWith(month)} aria-label={day} className={styles.day} {...drop(day)}>
            <header>
              <button title={label} aria-label={label + ", " + items.length + (items.length === 1 ? " item" : " items")}
                aria-current={day === today ? "date" : undefined} onClick={() => showDay(day)}>{Number(day.slice(-2))}</button>
              <button aria-label={"Add Item on " + day} onClick={() => add(day)}><Plus size={14}/></button>
            </header>
            <div className={styles.schedule}>
              {items.slice(0, 3).map(row => event(row))}
              {items.length > 3 && <button onClick={() => showDay(day)}>+{items.length - 3} more</button>}
            </div>
            {!!items.length && <button className={styles.badge} onClick={() => showDay(day)}>{items.length}</button>}
          </section>;
        })}
      </div>
      <section className={styles.tray} {...drop("")}>
        <h3>Unscheduled <span>{unscheduled.length}</span></h3>
        <p>Drag items here to clear their dates.</p>
        {unscheduled.slice(0, count).map(row => event(row, true))}
        {count < unscheduled.length && <button className={styles.more} onClick={() => setCount(count + pageSize)}>Show More Items</button>}
      </section>
    </div>
    {selected && <Modal title={dayLabel.format(new Date(selected))} onClose={() => setSelected(undefined)}>
      <div className={styles.agenda}>
        {events.slice(0, limit).map(row => event(row, true))}
        {events.length > limit && <button className={styles.more} onClick={() => setLimit(limit + pageSize)}>Show More Items</button>}
        <button className="bd-tool" onClick={() => {setSelected(undefined); add(selected);}}><CalendarPlus size={15}/>Add Item</button>
      </div>
    </Modal>}
  </>;
}
