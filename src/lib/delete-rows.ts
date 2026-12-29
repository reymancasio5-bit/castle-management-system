import type { BoardData, Task, Workspace } from "./domain";
import { packList, readList } from "./workspace-lists";

// Use the entire task collection, including archived tasks and filtered rows.
export function projectTaskIds(tasks: Task[], projectIds: ReadonlySet<string>) {
  return tasks.filter(task => task.projectId !== null && projectIds.has(task.projectId)).map(task => task.id);
}

export function sameTaskSelection(current: ReadonlySet<string>, confirmed: readonly string[]) {
  return current.size === confirmed.length && confirmed.every(id => current.has(id));
}

// Each saved column variant retains its own cells. Clear old references
// too, so switching a column back cannot revive a deleted row.
function pruneBoard(board: BoardData, deleted: Set<string>, related: Set<string>) {
  for (const id of deleted) {
    delete board.cells[id];
    if (board.cellAttachments) delete board.cellAttachments[id];
    delete board.membership[id];
  }
  board.order = board.order.filter(id => !deleted.has(id));
  const columns = [...board.columns, ...Object.values(board.variants ?? {}).flat()];
  const types = new Map(columns.map(column => [column.id, column.type]));
  for (const row of Object.values(board.cells)) {
    for (const [key, value] of Object.entries(row)) {
      const type = types.get(key);
      if (type === "connect" || type === "dependencies") {
        const ids = type === "connect" ? related : deleted;
        if (!ids.size) continue;
        const linked = readList(value);
        const kept = linked.filter(id => !ids.has(id));
        if (kept.length === linked.length) continue;
        if (kept.length) row[key] = packList(kept);
        else delete row[key];
      } else if (type === "mirror" && related.size) {
        // A mirror may refer to a connection column or directly to a related row.
        const [source] = readList(value);
        if (types.get(source) !== "connect" && related.has(source)) delete row[key];
      }
    }
  }
}

/** Mutate the private workspace copy only after authorizing the entire selection. */
export function removeRows(state: Workspace, taskIds: Set<string>, projectIds = new Set<string>()) {
  const keep = (item: { projectId?: string; taskId?: string }) =>
    !(item.projectId && projectIds.has(item.projectId)) && !(item.taskId && taskIds.has(item.taskId));
  state.tasks = state.tasks.filter(task => !taskIds.has(task.id));
  state.notifications = state.notifications.filter(keep);
  state.activity = state.activity.filter(keep);
  if (projectIds.size) {
    state.projects = state.projects.filter(project => !projectIds.has(project.id));
    state.threads = state.threads.filter(keep);
    // Moved tasks may have historical events from their original project.
    for (const task of state.tasks) task.activity = task.activity.filter(keep);
    // Invitations grant workspace access independently of an initial project.
    for (const invite of state.invitations) {
      if (invite.projectId && projectIds.has(invite.projectId)) delete invite.projectId;
    }
  }
  pruneBoard(state.boards.tasks, taskIds, projectIds);
  pruneBoard(state.boards.projects, projectIds, taskIds);
}
