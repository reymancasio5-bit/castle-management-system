"use client";

import { useId } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faBoxArchive, faTrash } from "@fortawesome/free-solid-svg-icons";
import { useWorkMutation } from "../work/mutations";
import type { BoardKind, BoardRow } from "./types";
import { Modal } from "./ui";

export type RowAction =
  | { action: "archive"; kind: BoardKind; ids: string[] }
  | { action: "delete"; kind: "tasks"; ids: string[] };

export function RowConfirmation({ target, rows, onClose, onSaved }: {
  target: RowAction; rows: BoardRow[]; onClose: () => void; onSaved: () => void;
}) {
  const { run, pending, error } = useWorkMutation();
  const descriptionId = useId();
  const { kind, ids, action } = target;
  const deleting = action === "delete";
  const singular = ids.length === 1;
  const noun = singular ? (kind === "tasks" ? "task" : "project") : kind;
  const label = deleting ? "Delete" : "Archive";
  const selected = new Set(ids);
  const items = rows.filter(row => selected.has(row.id));
  const stale = items.length !== ids.length;
  async function confirm() {
    const saved = deleting
      ? await run({ type: "deleteTasks", ids }, singular ? "Task deleted" : ids.length + " tasks deleted")
      : await run({ type: "archiveRows", board: kind, ids, archived: true }, "Archived");
    if (saved) onSaved();
  }
  return <Modal className="bd-row-confirm" busy={pending} descriptionId={descriptionId} onClose={onClose}
    title={<><span className={"bd-row-icon" + (deleting ? " bd-delete" : "")}>
      <Icon icon={deleting ? faTrash : faBoxArchive}/></span>{label} {ids.length} {noun}?</>}>
    <div id={descriptionId}>
      {stale ? <p role="alert">The selection has changed. Close this dialog and select the {noun} again.</p>
        : deleting ? <>
          <p>{singular ? <strong>“{items[0].name}”</strong> : "These tasks"} will be permanently deleted along with
            {singular ? " its" : " their"} subtasks, updates, submissions and unshared attachments.</p>
          <p><strong>This cannot be undone.</strong> To keep a recoverable copy, choose Archive instead.</p>
        </> : <>
          <p>{singular ? <strong>“{items[0].name}”</strong> : "The selected " + noun}
            {kind === "projects" ? (singular ? " and its tasks" : " and their tasks") : ""} will be hidden from active boards.</p>
          <p>Restore {singular ? "it" : "them"} from <strong>Board menu → Archived {kind}</strong>.</p>
        </>}
    </div>
    {deleting && !singular && !stale && <ul aria-label="Tasks to delete" tabIndex={0}>
      {items.map(item => <li key={item.id}>{item.name}</li>)}
    </ul>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" autoFocus disabled={pending} onClick={onClose}>Cancel</button>
      <button type="button" className={deleting ? "bd-confirm-delete" : "bd-primary"}
        disabled={pending || stale} onClick={confirm}>{pending ? (deleting ? "Deleting…" : "Archiving…") : label}</button>
    </footer>
  </Modal>;
}
