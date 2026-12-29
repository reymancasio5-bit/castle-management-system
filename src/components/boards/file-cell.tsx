"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPaperclip, faXmark } from "@fortawesome/free-solid-svg-icons";
import { CastleError } from "@/lib/domain";
import { useFileTransfer } from "@/lib/update-files";
import { useCastle } from "../castle-context";
import { SavedAttachments } from "../attachment-field";
import { AttachmentLinkInput, type AttachmentLink } from "../attachment-link-input";
import { readAttachments, type BoardCell } from "./column-values";
import { ColumnDialog } from "./column-dialog";

type Props = Pick<BoardCell, "row" | "column" | "value"> & { label: string; readOnly: boolean };

export function FileCell({label, row, column, value, readOnly}: Props) {
  const { localAuth, mode, mutate } = useCastle();
  const transfer = useFileTransfer();
  const files = readAttachments(value);
  const saved = [...(row.attachments?.[column.id] ?? []), ...files.map(({ key, name }) => ({
    id: key, name, size: column.name, createdAt: "", downloadable: true,
  }))];
  const target = { board: row.task ? "tasks" : "projects", rowId: row.id, columnId: column.id } as const;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function upload(incoming: File[]) {
    if (!incoming.length) return;
    setError("");
    setBusy(true);
    try {
      await transfer.upload({ type: "board", ...target }, incoming, added => {
        const next = JSON.stringify([...files, ...added.map(({ id, name }) => ({ key: id, name }))]);
        if (next.length > 32000) throw new CastleError("Remove a file before adding more.");
        return mutate({ type: "setBoardCell", ...target, value: next });
      });
    } catch (err) {
      setError(err instanceof CastleError ? err.message : "Could not save these files.");
    } finally { setBusy(false); }
  }
  async function edit(change: { link: AttachmentLink } | { remove: string }) {
    setError("");
    setBusy(true);
    try {
      const command = { type: "setBoardCell", ...target, value } as const;
      if ("link" in change) await mutate({ ...command, attachmentLinks: [change.link] });
      else if (files.some(file => file.key === change.remove)) {
        const kept = files.filter(file => file.key !== change.remove);
        await mutate({ ...command, value: kept.length ? JSON.stringify(kept) : "" });
      } else await mutate({ ...command, removeAttachmentIds: [change.remove] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the change.");
    } finally { setBusy(false); }
  }
  return <>
    <button type="button" className="bc-cell bc-open" aria-label={label} onClick={() => setOpen(true)}>
      <FontAwesomeIcon icon={faPaperclip}/><span>{saved.length === 1 ? saved[0].name : saved.length ? saved.length + " attachments" : "Files"}</span>
    </button>
    {open && <ColumnDialog title={label} className="bc-editor" onClose={() => setOpen(false)}>
      <header><h3>{label}</h3><button type="button" aria-label="Close files" onClick={() => setOpen(false)}><FontAwesomeIcon icon={faXmark}/></button></header>
      {localAuth ? <p>People with access to this item can download its files. {!readOnly && "Upload up to 20 files at a time, totaling 10 MiB or less."}</p> :
        <p>Files are saved in this browser only. Removing a link leaves the file available to other copies of this item.</p>}
      <SavedAttachments files={saved} disabled={busy} onRemove={readOnly ? undefined : remove => void edit({remove})}/>
      {!readOnly && <input type="file" aria-label="Attach files" multiple disabled={busy} onChange={e => {
        void upload(Array.from(e.target.files ?? []));
        e.target.value = "";
      }}/>}
      {!readOnly && (localAuth || mode === "demo") && <div className="bc-file">
        <AttachmentLinkInput disabled={busy} onAdd={link => void edit({link})}/>
      </div>}
      {busy && <p role="status">Saving files…</p>}
      {error && <p role="alert">{error}</p>}
    </ColumnDialog>}
  </>;
}
