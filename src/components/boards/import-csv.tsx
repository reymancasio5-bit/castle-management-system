"use client";

import { useMemo, useState } from "react";
import { useCastle } from "../castle-context";
import { accessibleProjects, noProjectLabel } from "../work/work-logic";
import { Modal } from "./ui";
import type { BoardKind } from "./types";
import { defaultProjectId } from "./task-project";
import { importFields, mapHeaders, parseCsv, prepareImport, type CsvFile } from "./csv";
import styles from "./import-csv.module.css";

export function ImportCsv({kind,projectFilter,onClose}:{kind:BoardKind;projectFilter?:string;onClose:()=>void}) {
  const { workspace, employee, mutate, notify } = useCastle();
  // Keep preview data stable as each confirmed row returns an updated workspace.
  const [source] = useState(workspace);
  const projects = accessibleProjects(source.projects, employee.role, employee.id);
  const fields = importFields(kind,source.boards[kind].columns);
  const [project,setProject] = useState(() => defaultProjectId(projects,projectFilter) ?? "");
  const [file,setFile] = useState<CsvFile>();
  const [mapping,setMapping] = useState<string[]>([]);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [done,setDone] = useState(0);
  const preview = useMemo(() => {
    if (!file) return;
    try {
      return {commands:prepareImport(kind,file.rows,mapping,source,project),error:""};
    } catch (e) {
      return {commands:[],error:e instanceof Error ? e.message : "Check your column mapping."};
    }
  },[kind,file,mapping,source,project]);
  if (employee.role === "Employee" || source.viewerId !== employee.id) return null;

  async function readFile(input?: File) {
    setError("");
    setFile(undefined);
    if (!input) return;
    setBusy(true);
    try {
      const csv = parseCsv(await input.text());
      setFile(csv);
      setMapping(mapHeaders(csv.headers,fields));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read this CSV.");
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!preview?.commands.length || busy) return;
    setBusy(true);
    setError("");
    let index = done;
    try {
      for (; index < preview.commands.length; index++) {
        await mutate(preview.commands[index]);
        setDone(index+1);
      }
      notify("Imported " + index + (index === 1 ? " " + kind.slice(0,-1) : " " + kind));
      onClose();
    } catch (e) {
      setError(index + " saved. Import stopped at row " + (index+2) + ". " +
        (e instanceof Error ? e.message : "Could not save this row."));
    } finally {
      setBusy(false);
    }
  }

  return <Modal title="Import CSV" onClose={() => {if (!busy) onClose();}}>
    <form className={"bd-form " + styles.form} onSubmit={event => { event.preventDefault(); void save(); }}>
      <p>Add new {kind} from a comma-separated file with column headings. Existing rows stay unchanged.</p>
      <label>CSV file<input type="file" accept=".csv,text/csv" disabled={busy || !!done}
        onChange={e => void readFile(e.target.files?.[0])}/></label>
      {file && <>
        <details open className={styles.mapping}>
          <summary>Match columns · {mapping.filter(Boolean).length} of {file.headers.length}</summary>
          {file.headers.map((label,index) => <label key={index}>
            <span>{label || "Column " + (index+1)}</span>
            <select value={mapping[index]} disabled={busy || !!done}
              onChange={event => {
                setError("");
                setMapping(mapping.map((field,i) => i === index ? event.target.value : field));
              }}>
              <option value="">Skip column</option>
              {fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
            </select>
          </label>)}
        </details>
        {kind === "tasks" && <label>Default project
          <select disabled={busy || !!done} value={project} onChange={event => setProject(event.target.value)}>
            <option value="">{noProjectLabel}</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>}
        {kind === "tasks" && <p>Blank project cells use the default. Enter “{noProjectLabel}” to keep a task standalone.</p>}
        <p>Use names or email addresses for people and YYYY-MM-DD for dates. Empty fields default to {employee.name}, today, To Do and Medium priority{kind === "tasks" ? ", with one estimated hour" : ""}.</p>
        {preview && !preview.error && <>
          <strong>Preview · {Math.min(5,file.rows.length)} of {file.rows.length} rows</strong>
          <div className={styles.preview}>
            <table>
              <thead><tr>{mapping.map((id,i) => id && <th key={i}>{fields.find(f => f.id === id)?.name}</th>)}</tr></thead>
              <tbody>{file.rows.slice(0,5).map((row,index) => <tr key={index}>
                {row.map((value,i) => mapping[i] && <td key={i} title={value}>{value || "—"}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
        </>}
      </>}
      {(error || preview?.error) && <p role="alert">{error || preview?.error}</p>}
      {busy && file && <p role="status">Saving {done} of {file.rows.length} rows…</p>}
      <footer>
        <button type="button" disabled={busy} onClick={onClose}>{done ? "Close" : "Cancel"}</button>
        <button className="bd-primary" disabled={busy || !preview?.commands.length}>{done ? "Resume import" : "Import rows"}</button>
      </footer>
    </form>
  </Modal>;
}
