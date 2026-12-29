import type { Attachment, Command, Workspace } from "./domain";
import { readAttachments } from "./workspace-lists";

export function mayUnlinkFiles(command: Command) {
  return command.type === "setBoardCell" || command.type === "setBoardColumns" ||
    ("removeAttachmentIds" in command && !!command.removeAttachmentIds?.length) ||
    command.type === "deleteTasks" || command.type === "deleteProjects" || command.type === "deleteMistake" ||
    (command.type === "changeBoard" && (command.action.kind === "deleteItems" || command.action.kind === "deleteBoard"));
}

export function links(state: Workspace, { activeOnly = false } = {}) {
  const keys = new Set<string>();
  function add(files?: Attachment[]) {
    for (const file of files ?? []) if (file.downloadable && !file.url) keys.add(file.id);
  }
  for (const board of [state.boards.tasks, state.boards.projects]) {
    // Saved Files variants must survive cleanup. Scoped responses only contain
    // cells for active columns, so inactive files still cannot be downloaded.
    const columns = activeOnly ? board.columns : [...board.columns,...Object.values(board.variants ?? {}).flat()];
    const active = new Set(columns.map(c => c.id));
    for (const row of Object.values(board.cellAttachments ?? {})) {
      for (const [id, files] of Object.entries(row)) if (active.has(id)) add(files);
    }
    const ids = new Set(columns.filter(c => c.type === "files").map(c => c.id));
    for (const row of Object.values(board.cells)) {
      for (const [id, value] of Object.entries(row)) {
        if (ids.has(id)) for (const file of readAttachments(value)) keys.add(file.key);
      }
    }
  }
  for (const project of state.projects) add(project.itemAttachments);
  for (const mistake of state.mistakes) add(mistake.itemAttachments);
  for (const task of state.tasks) {
    add(task.itemAttachments);
    for (const submission of task.submissions) add(submission.attachments);
  }
  for (const item of [...state.tasks, ...state.threads]) {
    add(item.attachments);
    for (const comment of item.comments) add(comment.attachments);
  }
  // An archive can be restored, so it retains file references for cleanup.
  // Downloads only consider rows that can open their Updates panel.
  for (const board of state.boards.standalone ?? []) {
    for (const row of board.rows) {
      if (activeOnly && row.archived) continue;
      add(row.itemAttachments);
      for (const update of row.updates ?? []) add(update.attachments);
    }
  }
  return keys;
}

// Full states include every board, archived row and inactive column.
// A file shared with a duplicated task, item or board survives deleting the original.
export function unlinkedFiles(previous: Workspace, next: Workspace) {
  const kept = links(next);
  return [...links(previous)].filter(key => !kept.has(key));
}
