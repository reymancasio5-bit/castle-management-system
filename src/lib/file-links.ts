import type { Command, Workspace } from "./domain";
import { readAttachments } from "./workspace-lists";

export function deletesItems(command: Command) {
  return command.type === "deleteTasks" || command.type === "deleteProjects" ||
    (command.type === "changeBoard" && (command.action.kind === "deleteItems" || command.action.kind === "deleteBoard"));
}

export function links(state: Workspace, { activeOnly = false } = {}) {
  const keys = new Set<string>();
  for (const board of [state.boards.tasks, state.boards.projects]) {
    // Saved Files variants must survive cleanup. Scoped responses only contain
    // cells for active columns, so inactive files still cannot be downloaded.
    const columns = [...board.columns,...Object.values(board.variants ?? {}).flat()];
    const ids = new Set(columns.filter(c => c.type === "files").map(c => c.id));
    for (const row of Object.values(board.cells)) {
      for (const [id, value] of Object.entries(row)) {
        if (ids.has(id)) for (const file of readAttachments(value)) keys.add(file.key);
      }
    }
  }
  for (const item of [...state.tasks, ...state.threads]) {
    for (const file of item.attachments) if (file.downloadable) keys.add(file.id);
    for (const comment of item.comments) {
      for (const file of comment.attachments ?? []) if (file.downloadable) keys.add(file.id);
    }
  }
  // An archive can be restored, so it retains file references for cleanup.
  // Downloads only consider rows that can open their Updates panel.
  for (const board of state.boards.standalone ?? []) {
    for (const row of board.rows) {
      if (!row.updates || (activeOnly && row.archived)) continue;
      for (const update of row.updates) {
        for (const file of update.attachments ?? []) if (file.downloadable) keys.add(file.id);
      }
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
