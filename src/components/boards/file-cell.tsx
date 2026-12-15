"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faDownload, faPaperclip, faXmark } from "@fortawesome/free-solid-svg-icons";
import { readAttachments } from "./column-values";
import { ColumnDialog } from "./column-dialog";

// Store bytes separately from the workspace snapshot to keep its JSON portable.
async function accessFiles<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("castle-board-files", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("files", mode);
      const request = operation(tx.objectStore("files"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

type Props = { label: string; value: string; onChange: (value: string) => void; readOnly: boolean };

export function FileCell({label, value, onChange, readOnly}: Props) {
  const files = readAttachments(value);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function upload(incoming: File[]) {
    if (!incoming.length) return;
    setError("");
    const added = incoming.map(file => ({ name: file.name, key: crypto.randomUUID() }));
    const next = JSON.stringify([...files, ...added]);
    if (next.length > 32000) {
      setError("Remove a file before adding more.");
      return;
    }
    setBusy(true);
    try {
      await accessFiles("readwrite", store => {
        const requests = added.map((entry, index) => store.add(incoming[index], entry.key));
        return requests[0];
      });
      onChange(next);
    } catch {
      setError("Could not save these files. Check your browser’s available storage.");
    } finally { setBusy(false); }
  }
  async function download(key: string, name: string) {
    setError("");
    try {
      const file: unknown = await accessFiles("readonly", store => store.get(key));
      if (!(file instanceof Blob)) {
        setError("This file isn’t available in this browser.");
        return;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      setError("Could not open this file.");
    }
  }
  return <>
    <button type="button" className="bc-cell bc-open" aria-label={label} onClick={() => setOpen(true)}>
      <FontAwesomeIcon icon={faPaperclip}/><span>{files.length === 1 ? files[0].name : files.length ? files.length + " files" : "Files"}</span>
    </button>
    {open && <ColumnDialog title={label} className="bc-editor" onClose={() => setOpen(false)}>
      <header><h3>{label}</h3><button type="button" aria-label="Close files" onClick={() => setOpen(false)}><FontAwesomeIcon icon={faXmark}/></button></header>
      <p>Files are saved in this browser only. Removing a link leaves the file available to other copies of this item.</p>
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
