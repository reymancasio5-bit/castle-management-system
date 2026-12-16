"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faDownload, faPaperclip, faXmark } from "@fortawesome/free-solid-svg-icons";
import { CastleError } from "@/lib/domain";
import { useFileTransfer } from "@/lib/update-files";
import { useCastle } from "../castle-context";
import { readAttachments, type BoardCell } from "./column-values";
import { ColumnDialog } from "./column-dialog";

type Props = Pick<BoardCell, "row" | "column" | "value"> & { label: string; onChange: (value: string) => void; readOnly: boolean };

export function FileCell({label, row, column, value, onChange, readOnly}: Props) {
  const { localAuth } = useCastle();
  const transfer = useFileTransfer();
  const files = readAttachments(value);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function upload(incoming: File[]) {
    if (!incoming.length) return;
    setError("");
    setBusy(true);
    try {
      await transfer.upload({
        type: "board", board: row.task ? "tasks" : "projects", rowId: row.id, columnId: column.id,
      }, incoming, added => {
        const next = JSON.stringify([...files, ...added.map(({ id, name }) => ({ key: id, name }))]);
        if (next.length > 32000) throw new CastleError("Remove a file before adding more.");
        onChange(next);
      });
    } catch (err) {
      setError(err instanceof CastleError ? err.message : "Could not save these files.");
    } finally { setBusy(false); }
  }
  async function download(id: string, name: string) {
    setError("");
    try { await transfer.download({ id, name }); }
    catch (err) { setError(err instanceof CastleError ? err.message : "Could not open this file."); }
  }
  return <>
    <button type="button" className="bc-cell bc-open" aria-label={label} onClick={() => setOpen(true)}>
      <FontAwesomeIcon icon={faPaperclip}/><span>{files.length === 1 ? files[0].name : files.length ? files.length + " files" : "Files"}</span>
    </button>
    {open && <ColumnDialog title={label} className="bc-editor" onClose={() => setOpen(false)}>
      <header><h3>{label}</h3><button type="button" aria-label="Close files" onClick={() => setOpen(false)}><FontAwesomeIcon icon={faXmark}/></button></header>
      {localAuth ? <p>People with access to this item can download its files. {!readOnly && "Upload up to 20 files at a time, totaling 10 MiB or less."}</p> :
        <p>Files are saved in this browser only. Removing a link leaves the file available to other copies of this item.</p>}
      {files.map(file => <div key={file.key} className="bc-file">
        <button type="button" onClick={() => void download(file.key, file.name)}><FontAwesomeIcon icon={faDownload}/> {file.name}</button>
        {!readOnly && <button type="button" disabled={busy} aria-label={"Remove " + file.name}
          onClick={() => onChange(files.length === 1 ? "" : JSON.stringify(files.filter(f => f.key !== file.key)))}><FontAwesomeIcon icon={faXmark}/></button>}
      </div>)}
      {!readOnly && <input type="file" aria-label="Attach files" multiple disabled={busy} onChange={e => {
        void upload(Array.from(e.target.files ?? []));
        e.target.value = "";
      }}/>}
      {busy && <p role="status">Saving files…</p>}
      {error && <p role="alert">{error}</p>}
    </ColumnDialog>}
  </>;
}
