"use client";

import { useId } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faBoxArchive, faTrash } from "@fortawesome/free-solid-svg-icons";
import { fullPage } from "@/lib/page-access";
import { projectTaskIds, sameTaskSelection } from "@/lib/delete-rows";
import { useCastle } from "../castle-context";
import { useWorkMutation } from "../work/mutations";
import type { BoardKind, BoardRow } from "./types";
import { Modal } from "./ui";

export type RowAction =
  | { action: "archive"; kind: BoardKind; ids: string[] }
  | { action: "delete"; kind: "tasks"; ids: string[] }
  | { action: "delete"; kind: "projects"; ids: string[]; taskIds: string[] };

export function RowConfirmation({ target, rows, onClose, onSaved }: {
  target: RowAction; rows: BoardRow[]; onClose: () => void; onSaved: () => void;
}) {
  const { run, pending, error } = useWorkMutation();
  const { workspace, employee } = useCastle();
  const descriptionId = useId();
  const { kind, ids, action } = target;
  const deleting = action === "delete";
  const singular = ids.length === 1;
  const noun = singular ? (kind === "tasks" ? "task" : "project") : kind;
  const label = deleting ? "Delete" : "Archive";
  const selected = new Set(ids);
  const items = rows.filter(row => selected.has(row.id));
  const projectDelete = target.action === "delete" && target.kind === "projects" ? target : null;
  const count = projectDelete?.taskIds.length ?? 0;
  const tasksChanged = projectDelete &&
    !sameTaskSelection(new Set(projectTaskIds(workspace.tasks, selected)), projectDelete.taskIds);
  const stale = items.length !== ids.length || !!tasksChanged;
  async function confirm() {
    if (stale) return;
    const saved = projectDelete
      ? await run({ type: "deleteProjects", ids, taskIds: projectDelete.taskIds },
          singular ? "Project deleted" : ids.length + " projects deleted")
      : deleting
        ? await run({ type: "deleteTasks", ids }, singular ? "Task deleted" : ids.length + " tasks deleted")
        : await run({ type: "archiveRows", board: kind, ids, archived: true }, "Archived");
    if (saved) onSaved();
  }
  return <Modal className="bd-row-confirm" busy={pending} descriptionId={descriptionId} onClose={onClose}
    title={<><span className={"bd-row-icon" + (deleting ? " bd-delete" : "")}>
      <Icon icon={deleting ? faTrash : faBoxArchive}/></span>{label} {ids.length} {noun}?</>}>
    <div id={descriptionId}>
      {stale ? <p role="alert">{tasksChanged ? "The linked tasks have changed." : "The selection has changed."} Close this dialog and select the {noun} again.</p>
        : deleting ? <>
          {projectDelete ? <>
            <p>{singular ? <strong>“{items[0].name}”</strong> : "These projects"} will be permanently deleted along with
              all related discussions, mistake records and unshared files.</p>
            <p>{count ? <><strong>{count} {count === 1 ? "task" : "tasks"}</strong> will also be deleted, including archived tasks.</>
              : fullPage(employee,"work") ? "No tasks are linked." : "No linked tasks are visible. Deletion requires access to every linked task."}</p>
            <p>Workspace members and invitations will remain. Their links to {singular ? "this project" : "these projects"} will be removed.</p>
          </> : <p>{singular ? <strong>“{items[0].name}”</strong> : "These tasks"} will be permanently deleted along with
            {singular ? " its" : " their"} subtasks, updates, submissions and unshared attachments.</p>}
          <p><strong>This cannot be undone.</strong> To keep a recoverable copy, choose Archive instead.</p>
        </> : <>
          <p>{singular ? <strong>“{items[0].name}”</strong> : "The selected " + noun}
            {kind === "projects" ? (singular ? " and its tasks" : " and their tasks") : ""} will be hidden from active boards.</p>
          <p>Restore {singular ? "it" : "them"} from <strong>Board menu → Archived {kind}</strong>.</p>
        </>}
    </div>
    {deleting && !singular && !stale && <ul aria-label={kind === "tasks" ? "Tasks to delete" : "Projects to delete"} tabIndex={0}>
      {items.map(item => <li key={item.id}>{item.name}</li>)}
    </ul>}
    {error && !stale && <p role="alert">{error}</p>}
    <footer>
      <button type="button" autoFocus disabled={pending} onClick={onClose}>Cancel</button>
      <button type="button" className={deleting ? "bd-confirm-delete" : "bd-primary"}
        disabled={pending || stale} onClick={confirm}>{pending ? (deleting ? "Deleting…" : "Archiving…") : label}</button>
    </footer>
  </Modal>;
}
