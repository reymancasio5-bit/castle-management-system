"use client";

import { useState, type FormEvent } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faXmark } from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "../castle-context";
import { AttachmentField, useAttachments } from "../attachment-field";
import { isActiveMember } from "@/lib/teams";
import { projectAccess } from "../work/work-logic";
import { ColumnDialog } from "./column-dialog";
import { type BoardCell, readList, packList, safeLink } from "./column-values";

type Props = BoardCell & { onChange: (value: string) => void; readOnly: boolean; onClose: () => void };
const multiple = ["people", "connect", "dependencies", "dropdown"];
const regions = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW";
function regionNames() {
  const formatter = new Intl.DisplayNames(["en"], {type:"region"});
  return regions.split(" ").map(code => formatter.of(code) ?? code).sort();
}
const mirrorFields: Record<string, string> = {
  name: "Name", person: "Person", status: "Status", priority: "Priority",
  date: "Date", description: "Description", effort: "Hours", progress: "Progress",
};

function cycleRisk({ column, rows, row }: BoardCell) {
  const blocked = new Set([row.id]);
  const children = new Map<string, string[]>();
  for (const item of rows) {
    for (const id of readList(item.values[column.id])) {
      const dependents = children.get(id) ?? [];
      dependents.push(item.id);
      children.set(id, dependents);
    }
  }
  for (const id of blocked) {
    for (const child of children.get(id) ?? []) blocked.add(child);
  }
  return blocked;
}

export function CellEditor(props: Props) {
  const { column, value, rows, related, columns, onChange, onClose, readOnly } = props;
  const { workspace, employee } = useCastle();
  const sources = related.filter(item => !item.project || projectAccess(item.project, employee));
  const { type, name } = column;
  const draft = useAttachments();
  const documentCell = (type === "doc" || type === "long-text") && !!(props.row.task || props.row.project);
  const close = () => { if (!draft.pending) onClose(); };
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => readList(value));
  const [error, setError] = useState("");
  const [locations] = useState(() => type === "country" ? regionNames() :
    type === "world-clock" ? ["UTC", ...Intl.supportedValuesOf("timeZone")] : []);
  const [start, end] = value.split("/");
  const useMulti = multiple.includes(type);
  const connections = columns.filter(c => c.type === "connect");
  const blocked = type === "dependencies" ? cycleRisk(props) : new Set<string>();
  const choices = type === "people" ? workspace.employees
    .filter(p => isActiveMember(p) || selected.includes(p.id))
    .map(p => ({ id: p.id, name: isActiveMember(p) ? p.name : p.name + " (inactive)" })) :
    type === "dropdown" ? (column.options ?? []).map(name => ({ id: name, name })) :
    type === "dependencies" ? rows : sources;
  const filtered = choices.filter(c => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  const tags = type === "tags"
    ? [...new Set(rows.flatMap(r => readList(r.values[column.id])))] : [];
  const [text, setText] = useState(type === "tags" ? selected.join(", ") : value);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (readOnly || draft.pending) return;
    if (documentCell) {
      if (text === value && !draft.count && !draft.removed.length && !draft.editingLink) return onClose();
      if (await draft.save({
        type: "setBoardCell", board: props.row.task ? "tasks" : "projects",
        rowId: props.row.id, columnId: column.id, value: text,
      })) onClose();
      return;
    }
    const data = new FormData(e.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    let next = text;
    if (locations.length) {
      next = field("location");
    } else if (useMulti) {
      next = packList(selected);
    } else if (type === "tags") {
      next = packList([...new Set(text.split(",").map(tag => tag.trim()).filter(Boolean))]);
    } else if (type === "timeline") {
      const from = field("from"), to = field("to");
      if (from > to) return setError("Choose an end date on or after the start.");
      next = from + "/" + to;
    } else if (type === "link") {
      const url = safeLink(field("url"));
      if (!url) return setError("Enter a valid http or https address.");
      next = packList([url, field("title")]);
    } else if (type === "mirror") {
      next = packList([field("source"), field("field")]);
    }
    if (next.length > 32000) return setError("This cell can hold up to 32,000 characters.");
    if (next !== value) onChange(next);
    onClose();
  }
  return <ColumnDialog title={name} className={"bc-editor " + (type === "doc" ? "bc-document" : "")} onClose={close}>
    <header>
      <h3>{name}</h3>
      <button type="button" aria-label="Close editor" onClick={close} disabled={draft.pending}><FontAwesomeIcon icon={faXmark}/></button>
    </header>
    <p>{props.row.name}</p>
    <form onSubmit={save}>
      {!!locations.length && <label>{type === "country" ? "Country Or Territory" : "Time Zone"}
        <select name="location" required defaultValue={value}>
          <option value="">Choose…</option>
          {locations.map(item => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
        </select>
      </label>}
      {useMulti && <>
        <input type="search" placeholder="Search…" aria-label={"Search " + name} value={query} onChange={e => setQuery(e.target.value)}/>
        <div className="bc-choices">
          {filtered.map(item => {
            const checked = selected.includes(item.id);
            const disabled = blocked.has(item.id) && !checked;
            return <label key={item.id} title={disabled ? "This would create a circular dependency" : undefined}>
              <input type="checkbox" checked={checked} disabled={disabled} onChange={() => setSelected(checked
                ? selected.filter(id => id !== item.id) : [...selected, item.id])}/>
              {item.name}
            </label>;
          })}
          {!filtered.length && <p>No matching options.</p>}
        </div>
      </>}
      {type === "timeline" && <div className="bc-range">
        <label>Start Date<input type="date" required name="from" defaultValue={start}/></label>
        <label>End Date<input type="date" required name="to" defaultValue={end}/></label>
      </div>}
      {type === "link" && <>
        <label>Address<input required type="url" name="url" defaultValue={selected[0]} placeholder="https://example.com" maxLength={8000}/></label>
        <label>Display Text<input name="title" defaultValue={selected[1]} maxLength={255}/></label>
      </>}
      {type === "mirror" && <>
        <label>Source
          <select name="source" required defaultValue={selected[0] ?? connections.at(-1)?.id ?? ""}>
            <option value="">Select A Source</option>
            {connections.length > 0 && <optgroup label="Connect Boards Columns">
              {connections.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
            </optgroup>}
            <optgroup label={props.row.task ? "Projects" : "Tasks"}>
              {sources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </optgroup>
          </select>
        </label>
        <label>Field
          <select name="field" defaultValue={selected[1] ?? "name"}>
            {Object.entries(mirrorFields).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </label>
      </>}
      {type === "tags" && <>
        <label>Tags, separated by commas<input value={text} maxLength={32000} onChange={e => setText(e.target.value)}/></label>
        <div className="bc-tags">{tags.map(tag => {
          const active = text.split(",").map(t => t.trim()).filter(Boolean);
          return <button key={tag} type="button" aria-pressed={active.includes(tag)} onClick={() => setText(
            (active.includes(tag) ? active.filter(t => t !== tag) : [...active, tag]).join(", ")
          )}>{tag}</button>;
        })}</div>
      </>}
      {["doc", "long-text"].includes(type) && <textarea value={text} onChange={e => setText(e.target.value)}
        readOnly={readOnly || draft.pending} aria-label={name} maxLength={32000} rows={type === "doc" ? 14 : 6}/>}
      {documentCell && <AttachmentField draft={draft} saved={props.row.attachments?.[column.id]} readOnly={readOnly}/>}
      {(error || draft.error) && <p role="alert">{error || draft.error}</p>}
      {!readOnly && <footer>
        {documentCell ? text && <button type="button" disabled={draft.pending} onClick={() => setText("")}>Clear text</button>
          : value && <button type="button" onClick={() => { onChange(""); onClose(); }}>Clear</button>}
        <button type="button" disabled={draft.pending} onClick={close}>Cancel</button>
        <button type="submit" disabled={draft.pending}>{draft.pending ? "Saving…" : "Save"}</button>
      </footer>}
    </form>
  </ColumnDialog>;
}
