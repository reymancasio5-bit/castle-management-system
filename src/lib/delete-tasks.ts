import type { BoardData, Workspace } from "./domain";
import { packList, readList } from "./workspace-lists";

// Each saved column variant retains its own cells. Clear old references
// too, so switching a column back cannot revive a deleted task.
function unlink(board: BoardData, ids: Set<string>, projectBoard: boolean) {
  const columns = [...board.columns, ...Object.values(board.variants ?? {}).flat()];
  const types = new Map(columns.map(column => [column.id, column.type]));
  const linkType = projectBoard ? "connect" : "dependencies";
  for (const row of Object.values(board.cells)) {
    for (const [key, value] of Object.entries(row)) {
      const type = types.get(key);
      if (type === linkType) {
        const linked = readList(value);
        const kept = linked.filter(id => !ids.has(id));
        if (kept.length === linked.length) continue;
        if (kept.length) row[key] = packList(kept);
        else delete row[key];
      } else if (projectBoard && type === "mirror") {
        // A mirror can refer to a connection column or directly to a task.
        const [source] = readList(value);
        if (types.get(source) !== "connect" && ids.has(source)) delete row[key];
      }
    }
  }
}

/** Mutate the private workspace copy only after authorizing the entire selection. */
export function removeTasks(state: Workspace, ids: Set<string>) {
  state.tasks = state.tasks.filter(task => !ids.has(task.id));
  state.notifications = state.notifications.filter(n => !n.taskId || !ids.has(n.taskId));
  state.activity = state.activity.filter(entry => !entry.taskId || !ids.has(entry.taskId));
  const { tasks, projects } = state.boards;
  for (const id of ids) {
    delete tasks.cells[id];
    delete tasks.membership[id];
  }
  tasks.order = tasks.order.filter(id => !ids.has(id));
  unlink(tasks, ids, false);
  unlink(projects, ids, true);
}
