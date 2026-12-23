"use client";

import { useMemo, useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import type { BoardImportCommand } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { Modal } from "./ui";
import { readImportFile, type ImportSheet } from "./import-reader";
import { structureSheet, type StructuredSheet } from "./import-structure";
import { defaultOptions, groupField, newTypes, planImport, type ImportOptions } from "./import-plan";
import styles from "./import-csv.module.css";

type Props = {
  onClose: () => void;
  onImported: (command: BoardImportCommand) => void;
};
const message = (error: unknown) => error instanceof Error ? error.message : "Check the selected file and columns.";

export function ImportCsv({onClose, onImported}: Props) {
  const { employee, mutate, notify, mode } = useCastle();
  const [viewerId] = useState(employee.id);
  const [file, setFile] = useState<File>();
  const [encoding, setEncoding] = useState("auto");
  const [sheets, setSheets] = useState<ImportSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [header, setHeader] = useState("");
  const [sheet, setSheet] = useState<StructuredSheet>();
  const [options, setOptions] = useState<ImportOptions>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"reading" | "saving">();
  const preview = useMemo(() => {
    if (!sheet || !options) return;
    try {
      return {plan: planImport(sheet, options), error: ""};
    } catch (e) {
      return {error: message(e)};
    }
  }, [sheet, options]);
  const plan = preview?.plan;
  const updateCount = sheet?.updates.reduce((n, updates) => n + updates.length, 0) ?? 0;
  const groupAt = options?.mapping.indexOf(groupField) ?? -1;
  const groupCount = sheet && groupAt >= 0 ? new Set(sheet.rows.map(r => r[groupAt]).filter(Boolean)).size : 0;
  const issue = error || preview?.error;
  if (viewerId !== employee.id) return null;

  function selectSheet(data: ImportSheet[], index: number, name: string, row?: number) {
    setError("");
    setSheetIndex(index);
    setHeader(row === undefined ? "" : String(row+1));
    try {
      const structured = structureSheet(data, index, row);
      const next = defaultOptions(structured, name);
      setHeader(String(structured.headerIndex + 1));
      setSheet(structured);
      setOptions(next);
    } catch (e) {
      setSheet(undefined);
      setOptions(undefined);
      setError(message(e));
    }
  }

  async function readFile(input: File | undefined, codec: string) {
    setError("");
    setFile(input);
    setEncoding(codec);
    setSheets([]);
    setSheet(undefined);
    setOptions(undefined);
    if (!input) return;
    setBusy("reading");
    try {
      const data = await readImportFile(input, codec);
      setSheets(data);
      selectSheet(data, Math.max(0, data.findIndex(s => s.rows.filter(r => r.some(Boolean)).length >= 2)), input.name);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(undefined);
    }
  }

  function change(patch: Partial<ImportOptions>) {
    setError("");
    if (options) setOptions({...options, ...patch});
  }
  function mapColumn(index: number, field: string) {
    if (!options) return;
    // Each board has one title and at most one group field. When either moves,
    // retain its previous column as plain text so no data is silently dropped.
    change({mapping: options.mapping.map((previous, i) => {
      if (i === index) return field;
      if ((field === "name" || field === groupField) && field === previous) return "new:text";
      return previous;
    })});
  }
  async function save() {
    if (!plan || busy || header !== String((sheet?.headerIndex ?? -1) + 1)) return;
    setBusy("saving");
    setError("");
    try {
      await mutate(plan.command);
      notify("Imported " + plan.command.rows.length + (plan.command.rows.length === 1 ? " item" : " items"));
      onImported(plan.command);
    } catch (e) {
      setError(message(e));
      setBusy(undefined);
    }
  }

  return <Modal title="Import CSV or Excel" className={styles.dialog} busy={!!busy} onClose={onClose}>
    <form className={"bd-form " + styles.form} onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className={styles.scroll}>
        <div className={styles.file}>
          <FileSpreadsheet size={26} aria-hidden/>
          <label>Excel or CSV file
            <input type="file" accept=".xlsx,.csv,.tsv,.txt" disabled={!!busy}
              onChange={e => void readFile(e.target.files?.[0], "auto")}/>
          </label>
          {!file && <p>Choose a monday.com workbook, a Plaky export or another table up to 10 MB.
            Review the columns before creating a new board. Tasks and projects stay unchanged.</p>}
        </div>
        <div className={styles.controls}>
          {file && !/\.xlsx$/i.test(file.name) && <label>Text encoding
            <select disabled={!!busy} value={encoding} onChange={e => void readFile(file, e.target.value)}>
              <option value="auto">Automatic</option><option value="utf-8">UTF-8</option>
              <option value="gb18030">GB18030 / GBK</option><option value="big5">Big5</option>
              <option value="utf-16le">UTF-16 LE</option><option value="utf-16be">UTF-16 BE</option>
            </select>
          </label>}
          {file && sheets.length > 1 && <label>Worksheet
            <select disabled={!!busy} value={sheetIndex} onChange={e => selectSheet(sheets, +e.target.value, file.name)}>
              {sheets.map((s, i) => <option value={i} key={i}>{s.name}</option>)}
            </select>
          </label>}
          {file && sheets.length > 0 && <label>Header row
            <input type="number" min={1} max={sheets[sheetIndex].rows.length} required disabled={!!busy} value={header}
              onChange={e => setHeader(e.target.value)}
              onBlur={() => {
                if (header !== String((sheet?.headerIndex ?? -1)+1)) selectSheet(sheets, sheetIndex, file.name, header ? +header-1 : undefined);
              }}/>
          </label>}
          {options && <label>Date order
            <select disabled={!!busy} value={options.dateOrder} onChange={e => change({dateOrder: e.target.value === "mdy" ? "mdy" : "dmy"})}>
              <option value="dmy">Day / Month / Year</option><option value="mdy">Month / Day / Year</option>
            </select>
          </label>}
        </div>
        {sheet && options && <>
          <div className={styles.summary}>
            <strong>{sheet.source === "Monday" ? "monday.com" : sheet.source} · {sheet.rows.length} {sheet.rows.length === 1 ? "item" : "items"}</strong>
            {!!groupCount && <span>{groupCount} {groupCount === 1 ? "group" : "groups"}</span>}
            <span>{options.mapping.filter(Boolean).length} of {sheet.headers.length} columns mapped</span>
            {!!sheet.skippedSummaries && <span>{sheet.skippedSummaries} summary {sheet.skippedSummaries === 1 ? "row" : "rows"} excluded</span>}
          </div>
          <div className={styles.board}>
            <label>Board name<input required maxLength={180} disabled={!!busy} value={options.name}
              onChange={e => change({name: e.target.value})}/></label>
            <div>
              <label className="bd-check"><input type="checkbox" disabled={!!busy} checked={options.shared}
                onChange={e => change({shared: e.target.checked})}/>Share with workspace</label>
              <p>{options.shared ? "Everyone in the workspace can view and edit this board." : "Only you and administrators can view and edit this board."}</p>
            </div>
          </div>
          {!!updateCount && <label className="bd-check"><input type="checkbox" disabled={!!busy}
            checked={options.includeUpdates} onChange={e => change({includeUpdates: e.target.checked})}/>
            Link {updateCount} {updateCount === 1 ? "update" : "updates and replies"} by item ID. Original authors and dates appear in the text.
          </label>}
          {!!sheet.unmatchedUpdates && <p>{sheet.unmatchedUpdates} {sheet.unmatchedUpdates === 1 ? "update has" : "updates have"} no unique matching item and will be omitted.</p>}
          {plan && <>
            <strong>Preview · {Math.min(5, sheet.rows.length)} of {sheet.rows.length} rows</strong>
            <div className={styles.preview}>
              <table>
                <thead><tr>{plan.destinations.map(({name,index}) => <th key={index}>{name}</th>)}</tr></thead>
                <tbody>{plan.normalized.map((row,index) => <tr key={index}>
                  {plan.destinations.map(({index:i}) => <td key={i} title={row[i]}>{row[i] || "—"}</td>)}
                </tr>)}</tbody>
              </table>
            </div>
          </>}
          <details open className={styles.mapping}>
            <summary>Match columns</summary>
            <div className={styles.list}>
              {sheet.headers.map((label, i) => {
                const example = sheet.rows.find(row => row[i])?.[i];
                return <label key={i}>
                  <span title={label}>{label}</span>
                  <small title={example}>{options.mapping[i] === "name" ? "Required on every row" : example ? "e.g. " + example : "Empty"}</small>
                  <select aria-label={"Map " + label} value={options.mapping[i]} disabled={!!busy}
                    onChange={e => mapColumn(i, e.target.value)}>
                    <option value="">Skip column</option>
                    <option value="name">Item name</option>
                    <option value={groupField}>Board group</option>
                    <optgroup label="Column type">
                      {Object.entries(newTypes).map(([value, text]) => <option key={value} value={"new:" + value}>{text}</option>)}
                    </optgroup>
                  </select>
                </label>;
              })}
            </div>
          </details>
          <p>Choose one item name and an optional board group. Names in the file stay on this board and won’t assign work.</p>
        </>}
      </div>
      {issue && <p role="alert">{issue}</p>}
      <footer>
        <small role="status">{busy === "saving" ? "Saving board…" : busy ? "Reading file…" :
          mode === "demo" ? "Demo · Saved in this browser only" : plan ? plan.command.columns.length + " new columns" : ""}</small>
        <button type="button" disabled={!!busy} onClick={onClose}>Cancel</button>
        <button className="bd-primary" disabled={!!busy || !plan || header !== String((sheet?.headerIndex ?? -1)+1)}>Import board</button>
      </footer>
    </form>
  </Modal>;
}
