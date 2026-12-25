"use client";

import { useRef, useState } from "react";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Columns3, Copy, Layers3, Palette, Plus, Trash2, X,
} from "lucide-react";
import type { BoardAction, BoardColumn, StandaloneBoard } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { newTypes } from "./import-plan";
import { labelColor, labelStyle } from "./types";
import { Modal } from "./ui";
import styles from "./structure-editor.module.css";

export type StructurePanel =
  | { kind: "addColumn" } | { kind: "column"; id: string }
  | { kind: "addGroup" } | { kind: "group"; id: string };

type Props = { board: StandaloneBoard; panel: StructurePanel; onClose: () => void; onGroupAdded: () => void };
type Choice = { key: number; name: string; color: string; original?: string; used: number };
const palette = [
  ["Blue", "#357bed"], ["Teal", "#00ab94"], ["Green", "#71ad46"], ["Orange", "#ff9e36"],
  ["Red", "#e44869"], ["Pink", "#df55ae"], ["Purple", "#9065df"], ["Indigo", "#6372dd"],
];

// Capture one snapshot for the draft. Each original label keeps its identity
// through renames and ordering changes, even if two names are swapped.
function initialChoices(board: StandaloneBoard, column?: BoardColumn) {
  const counts = new Map<string, number>();
  if (column && column.id !== "name") {
    for (const row of board.rows) {
      const value = row.cells[column.id];
      if (!value) continue;
      if (value.length > 180 || value !== value.trim()) {
        return { choices: [], problem: "Shorten values to 180 characters and trim spaces before converting to labels." };
      }
      counts.set(value, (counts.get(value) ?? 0) + 1);
      if (counts.size > 100) return { choices: [], problem: "This column has more than 100 different values. Combine some values before converting to labels." };
    }
  }
  const existing = column?.type === "label" ? column.options : undefined;
  const names = existing?.length ? existing : counts.size ? [...counts.keys()] : ["To Do", "In Progress", "Done"];
  const source = column?.type === "label" && existing?.length ? column :
    { id: "label", name: "Status", type: "label", width: 150, options: names };
  const choices = names.map((name, key) => ({
    key, name, color: labelColor(source, name), original: existing?.includes(name) ? name : undefined,
    used: counts.get(name) ?? 0,
  }));
  return { choices, problem: "" };
}

function ColorInput({ name, value, onChange }: { name: string; value: string; onChange: (color: string) => void }) {
  return <label className={styles.picker} title={name} style={labelStyle(value)}>
    <Palette size={16} aria-hidden/>
    <input type="color" aria-label={name} value={value} onChange={event => onChange(event.target.value)}/>
  </label>;
}

function Labels({ choices, update }: { choices: Choice[]; update: (choices: Choice[]) => void }) {
  const nextId = useRef(choices.reduce((key, choice) => Math.max(key, choice.key + 1), 0));
  function change(choice: Choice, patch: Partial<Choice>) {
    update(choices.map(current => current.key === choice.key ? { ...current, ...patch } : current));
  }
  function shift(index: number, step: number) {
    const next = choices.slice();
    next.splice(index + step, 0, ...next.splice(index, 1));
    update(next);
  }
  function add() {
    const key = nextId.current++;
    update([...choices, { key, name: "", color: palette[key % palette.length][1], used: 0 }]);
  }
  return <section className={styles.labels} aria-label="Label Settings">
    <div className={styles.line}>
      <strong>Labels <small>{choices.length} / 100</small></strong>
      <button type="button" onClick={add} disabled={choices.length >= 100}><Plus size={15}/>Add Label</button>
    </div>
    <div className={styles.choices}>
      {choices.map((choice, index) => {
        const number = index + 1;
        const locked = (choice.used > 0 && !choice.original) || choice.original === "__proto__";
        return <div className={styles.choice} key={choice.key}>
          <ColorInput name={"Color " + number} value={choice.color} onChange={color => change(choice, {color})}/>
          <input aria-label={"Label " + number} value={choice.name} required autoFocus={!choice.name}
            maxLength={180} placeholder="Label Name" readOnly={locked}
            onChange={event => change(choice, {name: event.target.value})}/>
          <button type="button" aria-label={"Move Label " + number + " Up"} title="Move Label Up"
            disabled={!index} onClick={() => shift(index, -1)}><ArrowUp size={15}/></button>
          <button type="button" aria-label={"Move Label " + number + " Down"} title="Move Label Down"
            disabled={number === choices.length} onClick={() => shift(index, 1)}><ArrowDown size={15}/></button>
          <button type="button" className={styles.danger} aria-label={"Remove Label " + number}
            title={choice.used ? "Used by " + choice.used + " items. Reassign them first." : "Remove Label"}
            disabled={!!choice.used} onClick={() => update(choices.filter(item => item.key !== choice.key))}>
            <X size={16}/>
          </button>
        </div>;
      })}
    </div>
    {choices.some(choice => choice.used > 0) && <p>
      {choices.some(choice => choice.used && !choice.original)
        ? "Save this conversion first, then rename the labels."
        : "Renaming a label updates every item that uses it. Reassign items before removing a label."}
    </p>}
  </section>;
}

export function StructureEditor(props: Props) {
  const { board, panel } = props;
  return <Draft key={[board.id, panel.kind, "id" in panel ? panel.id : ""].join("/")} {...props}/>;
}

function Draft({ board, panel, onClose, onGroupAdded }: Props) {
  const { mutate } = useCastle();
  const [initial] = useState(board);
  const isColumn = panel.kind === "addColumn" || panel.kind === "column";
  const column = panel.kind === "column" ? initial.columns.find(c => c.id === panel.id) : undefined;
  const group = panel.kind === "group" ? initial.groups.find(g => g.id === panel.id) : undefined;
  const current = column ?? group;
  const primary = column?.id === "name";
  const noun = isColumn ? "Column" : "Group";
  const [name, setName] = useState(current?.name ?? "");
  const [type, setType] = useState(column?.type ?? "text");
  const [width, setWidth] = useState(String(column?.width ?? 170));
  const [color, setColor] = useState(group?.color ?? palette[board.groups.length % palette.length][1]);
  const [initialLabels] = useState(() => isColumn ? initialChoices(initial, column) : { choices: [], problem: "" });
  const [choices, setChoices] = useState<Choice[]>(initialLabels.choices);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const items = isColumn ? initial.columns : initial.groups;
  const index = items.findIndex(item => item.id === current?.id);
  const stale = ("id" in panel && !current) || (initial.revision ?? 0) !== (board.revision ?? 0);
  const changed = current && (name.trim() !== current.name || (column
    ? type !== column.type || Number(width) !== column.width || (type === "label" && choices !== initialLabels.choices)
    : color !== group?.color));
  const options = choices.map(choice => choice.name.trim());
  const labelError = type !== "label" ? "" : initialLabels.problem ||
    (!options.length ? "Add at least one label." : new Set(options).size !== options.length ? "Give each label a different name." : "");
  const title = deleting ? "Delete " + noun + "?" : current ? noun + " Settings" : "Add " + noun;
  const disabled = busy || stale;
  const locked = disabled || !!changed;
  const affected = deleting ? initial.rows.filter(row =>
    column ? !!row.cells[column.id] : row.groupId === group?.id).length : 0;

  async function commit(action: BoardAction, message: string) {
    if (disabled) return;
    setBusy(true);
    setError("");
    try {
      await mutate({ type: "changeBoard", boardId: initial.id, revision: initial.revision ?? 0, action }, message);
      if (action.kind === "addGroup") onGroupAdded();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save changes. Please try again.");
      setBusy(false);
    }
  }
  function save() {
    if (!name.trim() || labelError || (type === "label" && options.includes(""))) return;
    const base = { id: current?.id ?? crypto.randomUUID(), name: name.trim() };
    if (!isColumn) {
      void commit({ kind: group ? "updateGroup" : "addGroup", group: { ...base, color } },
        group ? "Group updated" : "Group added");
      return;
    }
    const field = { ...base, type, width: Number(width),
      ...(type === "label" && { options, colors: choices.map(choice => choice.color) }) };
    const labelMap = Object.fromEntries(choices.flatMap((choice, i) =>
      choice.original && choice.original !== options[i] ? [[choice.original, options[i]]] : []));
    if (column) void commit({ kind: "updateColumn", column: field,
      ...(type === "label" && Object.keys(labelMap).length && { labelMap }) }, "Column updated");
    else void commit({ kind: "addColumn", column: field }, "Column added");
  }
  function move(step: -1 | 1) {
    const beforeId = items[step === -1 ? index - 1 : index + 2]?.id;
    if (column) void commit({ kind: "moveColumn", columnId: column.id, beforeId }, "Column moved");
    if (group) void commit({ kind: "moveGroup", groupId: group.id, beforeId }, "Group moved");
  }
  function duplicate() {
    if (column) void commit({ kind: "duplicateColumn", columnId: column.id }, "Column duplicated");
    if (group) void commit({ kind: "duplicateGroup", groupId: group.id }, "Group duplicated");
  }
  function remove() {
    if (column) void commit({ kind: "deleteColumn", columnId: column.id }, "Column deleted");
    if (group) void commit({ kind: "deleteGroup", groupId: group.id }, "Group deleted");
  }

  return <Modal title={<><span className={styles.symbol}>{isColumn ? <Columns3/> : <Layers3/>}</span>{title}</>}
    className={styles.editor} onClose={onClose} busy={busy}>
    {deleting ? <div className={styles.body}>
      <p>Permanently delete <strong>“{current?.name}”</strong>?
        {column ? " This removes the column and " + affected + (affected === 1 ? " saved value." : " saved values.")
          : affected ? " " + affected + (affected === 1 ? " item will move" : " items will move") + " to Ungrouped. All item data will be kept." : " This group is empty."}
      </p>
      <footer>
        <button autoFocus disabled={busy} onClick={() => {setDeleting(false); setError("");}}>Cancel</button>
        <button disabled={disabled} onClick={remove} className={styles.remove}>Delete {noun}</button>
      </footer>
    </div> : <form className={styles.body} onSubmit={event => {event.preventDefault(); save();}}>
      <fieldset disabled={disabled} className={styles.body}>
        <label className={styles.field}>{noun} Name
          <input autoFocus required maxLength={180} value={name} onFocus={event => event.target.select()}
            onChange={event => setName(event.target.value)} placeholder={isColumn ? "e.g. Priority" : "e.g. Upcoming"}/>
        </label>
        {isColumn ? <>
          <div className={styles.pair}>
            <label className={styles.field}>Column Type
              <select value={type} disabled={primary} onChange={event => setType(event.target.value)}>
                {Object.entries(newTypes).map(([value, text]) => <option value={value} key={value}>
                  {value === "long-text" ? "Long Text" : value === "person-name" ? "People (Names)" : text}
                </option>)}
              </select>
            </label>
            <label className={styles.field}>Width (px)
              <input type="number" min={40} max={1600} required value={width} onChange={event => setWidth(event.target.value)}/>
            </label>
          </div>
          {primary && <p>The first column holds item names and stays pinned to the left.</p>}
          {column && type !== column.type && <p>Existing values must fit the new type. Incompatible changes will be blocked.</p>}
          {type === "label" && !initialLabels.problem && <Labels choices={choices} update={setChoices}/>}
          {labelError && <p role="alert">{labelError}</p>}
        </> : <div className={styles.field}>
          Group Color
          <div className={styles.palette}>
            {palette.map(([title, swatch]) => <button type="button" key={swatch} aria-label={title} title={title}
              style={labelStyle(swatch)} aria-pressed={color.toLowerCase() === swatch} onClick={() => setColor(swatch)}>
              {color.toLowerCase() === swatch && <Check size={17}/>}
            </button>)}
            <ColorInput name="Group Color" value={color} onChange={setColor}/>
          </div>
        </div>}
      </fieldset>
      {current && <section className={styles.actions} aria-label={noun + " Actions"}>
        {!primary && <>
          <button type="button" disabled={locked || index <= (isColumn ? 1 : 0)} onClick={() => move(-1)}>
            {isColumn ? <><ArrowLeft/>Move Left</> : <><ArrowUp/>Move Up</>}
          </button>
          <button type="button" disabled={locked || index === items.length - 1} onClick={() => move(1)}>
            {isColumn ? <><ArrowRight/>Move Right</> : <><ArrowDown/>Move Down</>}
          </button>
        </>}
        <button type="button" disabled={locked} onClick={duplicate}><Copy/>Duplicate {noun}</button>
        {!primary && <button type="button" className={styles.danger} disabled={locked} onClick={() => setDeleting(true)}>
          <Trash2/>Delete {noun}
        </button>}
        {changed && <p>Save your changes before using these actions.</p>}
      </section>}
      <footer>
        <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="bd-primary" disabled={disabled || !name.trim() || !!labelError || (type === "label" && options.includes(""))}>
          {busy ? "Saving…" : current ? "Save Changes" : "Add " + noun}
        </button>
      </footer>
    </form>}
    {(stale || error) && <p className={styles.error} role="alert">
      {stale ? "The board changed. Reopen these settings to review the latest version." : error}
    </p>}
  </Modal>;
}
