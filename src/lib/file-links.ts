import type { Workspace } from "./domain";
import { readAttachments } from "./workspace-lists";

export function links(state: Workspace) {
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
  return keys;
}

// Full states include every board, archived row and inactive column.
// A file shared with a duplicated task must survive deleting the original.
export function unlinkedFiles(previous: Workspace, next: Workspace) {
  const kept = links(next);
  return [...links(previous)].filter(key => !kept.has(key));
}
