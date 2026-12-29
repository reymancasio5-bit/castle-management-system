"use client";

import { useEffect, useState } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import {
  faArrowUpRightFromSquare, faChevronDown, faCirclePlay, faCircleStop, faFileLines, faLink,
  faPaperclip, faPlus, faRotateLeft, faStar, faThumbsUp, faUser, faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { projectAccess } from "../work/work-logic";
import { useCastle } from "../castle-context";
import { labelColor, labelStyle } from "./types";
import { type BoardCell, displayCustom, linkedRows, packList, readList, readTimer, safeLink, showClock } from "./column-values";
import { columnOptions } from "./column-center";
import { FileCell } from "./file-cell";
import { CellEditor } from "./cell-editor";
import "./custom-cell.css";

export { displayCustom } from "./column-values";

type Props = BoardCell & { onChange: (value: string) => void; readOnly: boolean };
const inputTypes: Record<string, string> = {
  text: "text", numbers: "number", date: "date", week: "week", hour: "time",
  email: "email", phone: "tel", location: "text",
};

function InputCell({column, value, onChange, readOnly}: Props) {
  const {notify} = useCastle();
  const {name, type} = column;
  const href = !value ? "" : type === "email" ? "mailto:" + encodeURIComponent(value) :
    type === "phone" ? "tel:" + value.replace(/[^+\d]/g,"") :
    type === "location" ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(value) : "";
  return <div className="bc-cell bc-input">
    <input key={value} type={inputTypes[type]} aria-label={name} defaultValue={value} title={value}
      disabled={readOnly} step={type === "numbers" ? "any" : undefined} maxLength={32000}
      pattern={type === "phone" ? "[+0-9\\(\\) .\\-]{3,30}" : undefined}
      onBlur={e => {
        const input = e.currentTarget;
        if (!input.validity.valid) {
          notify(input.validationMessage);
          input.value = value;
        } else if (input.value !== value) onChange(input.value);
      }}
      onKeyDown={e => {
        if (e.key === "Escape") { e.currentTarget.value = value; e.currentTarget.blur(); }
        if (e.key === "Enter") e.currentTarget.blur();
      }}/>
    {href && <a title={"Open " + value} href={href} target="_blank" rel="noreferrer"><Icon icon={faArrowUpRightFromSquare}/></a>}
  </div>;
}

function Timer({column, value, onChange, readOnly}: Props) {
  const [now, setNow] = useState(() => Date.now());
  const timer = readTimer(value, now);
  useEffect(() => {
    if (!timer.running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [timer.running]);
  return <div className="bc-cell bc-timer">
    <button type="button" aria-label={(timer.running ? "Stop " : "Start ") + column.name} disabled={readOnly}
      onClick={() => {
        const current = Date.now();
        const elapsed = readTimer(value, current).ms;
        onChange(timer.running ? String(elapsed) : elapsed + "/" + current);
      }}>
      <Icon icon={timer.running ? faCircleStop : faCirclePlay} color={timer.running ? "var(--bd-danger)" : "var(--bd-timer-start)"}/>
      {timer.text}
    </button>
    {!timer.running && !!timer.ms && !readOnly &&
      <button type="button" title="Reset Timer" onClick={() => onChange("")}><Icon icon={faRotateLeft}/></button>}
  </div>;
}

function WorldClock({column, value, readOnly, onOpen}: Props & {onOpen: () => void}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!value) return;
    const interval = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(interval);
  }, [value]);
  return <button type="button" className="bc-cell bc-open" aria-label={column.name} title={value} disabled={readOnly} onClick={onOpen}>
    <span>{showClock(value, now)}</span><Icon icon={faChevronDown}/>
  </button>;
}

export function CustomCell(props: Props) {
  const { employee, workspace, openTask, openProject } = useCastle();
  const [open, setOpen] = useState(false);
  const { value, column, row, onChange, readOnly } = props;
  const { name, type } = column;
  const display = displayCustom({ ...props, people: workspace.employees, viewerId: employee.id });
  const control = { "aria-label": name, disabled: readOnly };
  if (Object.hasOwn(inputTypes, type)) return <InputCell {...props}/>;
  if (["status", "priority", "label"].includes(type)) {
    const options = column.options ?? columnOptions(type) ?? [];
    // A large import can repeat the same 100 choices in every cell. Populate
    // long lists before the native picker opens, including keyboard navigation.
    const lazy = type === "label" && options.length > 12;
    const choices = lazy && !open ? [] : options;
    const color = labelColor(column,value);
    return <select {...control} className="bc-cell bc-label" title={value} style={labelStyle(color)}
      onPointerDown={lazy ? () => setOpen(true) : undefined}
      onFocus={lazy ? () => setOpen(true) : undefined}
      onBlur={lazy ? () => setOpen(false) : undefined}
      value={value} onChange={event => onChange(event.target.value)}>
      <option value="" aria-label="None"> </option>
      {value && !choices.includes(value) && <option>{value}</option>}
      {choices.map(option => <option key={option}>{option}</option>)}
    </select>;
  }
  if (["creation-log","last-updated","auto-number","item-id","formula"].includes(type)) {
    const title = column.type === "formula" ? column.formula || "Set a formula in column settings" : display;
    return <span className="bc-cell bc-read" title={title}>
      <span>{display || (type === "formula" ? "Set formula" : "—")}</span>
    </span>;
  }
  if (type === "progress") return <div className="bc-cell bc-progress">
    <progress max={100} value={Number.parseInt(display, 10) || 0} aria-label={name}/>{display || "0%"}
  </div>;
  if (type === "button" && row.project && !projectAccess(row.project,employee)) return null;
  if (type === "button") return <div className="bc-cell"><button type="button" className="bc-detail"
    onClick={() => row.task ? openTask(row.id) : openProject(row.id)}>Open Item</button></div>;
  if (type === "files") return <FileCell {...props} label={name}/>;
  if (type === "time-tracking") return <Timer {...props}/>;
  if (type === "checkbox") return <div className="bc-cell"><input type="checkbox" {...control} checked={value === "true"}
    onChange={e => onChange(e.target.checked ? "true" : "")}/></div>;
  if (type === "color") return <div className="bc-cell bc-color">
    <input type="color" {...control} key={value} defaultValue={/^#[\da-f]{6}$/i.test(value) ? value : "#8e70e6"}
      onChange={e => onChange(e.target.value)}/>
    {value || "Select"}
    {value && !readOnly && <button type="button" title="Clear Color" onClick={() => onChange("")}><Icon icon={faXmark}/></button>}
  </div>;
  if (type === "rating") return <div className="bc-cell bc-rating" aria-label={name} role="group">
    {[1,2,3,4,5].map(n => <button type="button" key={n} aria-label={n + (n === 1 ? " star" : " stars")}
      aria-pressed={value === String(n)} disabled={readOnly} style={{color: n <= Number(value) ? "var(--bd-rating)" : "var(--bd-icon)"}}
      onClick={() => onChange(value === String(n) ? "" : String(n))}><Icon icon={faStar}/></button>)}
  </div>;
  if (type === "vote") {
    const voters = readList(value);
    const active = voters.includes(employee.id);
    return <button {...control} type="button" aria-pressed={active} className="bc-cell bc-vote"
      title={workspace.employees.filter(e => voters.includes(e.id)).map(e => e.name).join(", ")}
      onClick={() => onChange(packList(active ? voters.filter(id => id !== employee.id) : [...voters,employee.id]))}>
      <Icon icon={faThumbsUp}/>{voters.length}
    </button>;
  }
  const url = type === "link" ? safeLink(readList(value)[0]) : undefined;
  const linked = ["mirror", "dependencies", "connect"].includes(type) ? linkedRows(props) : [];
  const canRead = ["doc", "long-text"].includes(type);
  const attachmentCount = row.attachments?.[column.id]?.length ?? 0;
  const icon = type === "doc" ? faFileLines : type === "people" ? faUser :
    ["connect","link"].includes(type) ? faLink : undefined;
  return <>
    {type === "world-clock" ? <WorldClock {...props} onOpen={() => setOpen(true)}/> :
      <div className="bc-cell">
        <button type="button" className={"bc-cell bc-open bc-" + type} aria-label={name}
          title={display} onClick={() => setOpen(true)} disabled={readOnly && !canRead}>
          {icon && <Icon icon={icon}/>}
          {!display && !icon && !readOnly && <Icon className="bc-empty" icon={faPlus}/>}
          {display && (["dropdown","tags"].includes(type)
            ? readList(value).map(text => <span className="bc-tag" key={text}>{text}</span>)
            : <span>{canRead ? value : display}</span>)}
          {attachmentCount > 0 && <span className="bc-attachment-count"><Icon icon={faPaperclip}/>{attachmentCount}</span>}
        </button>
        {url && <a title={"Open " + display} href={url} target="_blank" rel="noreferrer"><Icon icon={faArrowUpRightFromSquare}/></a>}
        {linked.length === 1 && (!linked[0].project || projectAccess(linked[0].project, employee)) && <button type="button" className="bc-source" title={"Open " + linked[0].name}
          onClick={() => linked[0].task ? openTask(linked[0].id) : openProject(linked[0].id)}>
          <Icon icon={faArrowUpRightFromSquare}/>
        </button>}
      </div>}
    {open && <CellEditor {...props} onClose={() => setOpen(false)}/>}
  </>;
}
