import {
  CastleError, type BoardColumn, type BoardData, type BoardGroup, type Command,
  type Employee, type Priority, type Project, type Task,
} from "./domain";

export function setColumns(board: BoardData, columns: BoardColumn[]) {
  const builtins = board.columns.filter(c => c.builtin);
  const next = new Map(columns.filter(c => c.builtin).map(c => [c.id, c.type]));
  if (columns[0].id !== "name" || next.size !== builtins.length || builtins.some(c => next.get(c.id) !== c.type)) {
    throw new CastleError("Keep the name column first and hide built-in columns to remove them from view.", "BUILTIN_COLUMN");
  }
  const ids = new Set(columns.map(c => c.id));
  for (const [activeId, saved] of Object.entries(board.variants ?? {})) {
    if (saved.some(c=>ids.has(c.id))) {
      throw new CastleError("This column changed. Reload the board and try again.", "COLUMN_CONFLICT", 409);
    }
    if (!ids.has(activeId) && saved.some(c=>c.builtin)) {
      throw new CastleError("Hide this column or restore its original type.", "BUILTIN_COLUMN");
    }
  }
  for (const old of board.columns) {
    if (!ids.has(old.id)) {
      const removed = [old,...(board.variants?.[old.id] ?? [])];
      for (const row of Object.values(board.cells)) for (const col of removed) delete row[col.id];
      if (board.cellAttachments) {
        for (const [id, row] of Object.entries(board.cellAttachments)) {
          for (const col of removed) delete row[col.id];
          if (!Object.keys(row).length) delete board.cellAttachments[id];
        }
      }
      if (board.variants) delete board.variants[old.id];
    }
  }
  // Formulas refer to human-readable names. Keep references intact across renames.
  const renamed = new Map<string, string>();
  for (const previous of board.columns) {
    const next = columns.find(c => c.id === previous.id);
    if (next && next.name !== previous.name) renamed.set(previous.name.toLowerCase(), next.name);
  }
  function updateFormula(column: BoardColumn) {
    if (!renamed.size || !column.formula) return column;
    const formula = column.formula.replace(/\{([^{}]+)\}/g, (match, key: string) => {
      const next = renamed.get(key.trim().toLowerCase());
      return next ? "{" + next + "}" : match;
    });
    if (formula.length > 4000) throw new CastleError("Renaming would exceed the formula size limit.", "FORMULA_LIMIT");
    return { ...column, formula };
  }
  board.columns = columns.map(updateFormula);
  if (renamed.size && board.variants) {
    for (const id of Object.keys(board.variants)) board.variants[id] = board.variants[id].map(updateFormula);
  }
}

export function duplicateColumn(
  board: BoardData, command: Extract<Command, {type: "duplicateBoardColumn"}>, writableIds: Iterable<string>,
) {
  const index = board.columns.findIndex(c => c.id === command.columnId);
  const source = board.columns[index];
  if (!source) throw new CastleError("Column could not be found.", "NOT_FOUND", 404);
  if (source.builtin) throw new CastleError("Only custom columns can be duplicated.", "BUILTIN_COLUMN");
  const copy = { ...structuredClone(source), id: crypto.randomUUID(), name: command.name };
  board.columns.splice(index + 1, 0, copy);
  if (!command.copyValues || ["files", "vote", "time-tracking"].includes(source.type)) return;
  for (const id of writableIds) {
    const row = board.cells[id];
    if (row && Object.hasOwn(row, source.id)) row[copy.id] = row[source.id];
    const files = board.cellAttachments?.[id];
    if (files?.[source.id]) files[copy.id] = [...files[source.id]];
  }
}

export function setGroups(board: BoardData, groups: BoardGroup[]) {
  const ids = new Set(groups.map(g => g.id));
  for (const [rowId, groupId] of Object.entries(board.membership)) {
    if (!ids.has(groupId)) delete board.membership[rowId];
  }
  board.groups = groups;
}

export function assignGroup(board: BoardData, rowId: string, groupId?: string) {
  if (groupId === undefined) return;
  if (!groupId) {
    delete board.membership[rowId];
    return;
  }
  if (!board.groups.some(g => g.id === groupId)) {
    throw new CastleError("Group could not be found.", "NOT_FOUND", 404);
  }
  board.membership[rowId] = groupId;
}

export function setCell(board: BoardData, rowId: string, columnId: string, value: string) {
  const column = board.columns.find(c => c.id === columnId);
  if (!column) throw new CastleError("Column could not be found.", "NOT_FOUND", 404);
  if (column.builtin) throw new CastleError("Edit built-in fields on the task or project.", "BUILTIN_COLUMN");
  const cells = board.cells[rowId] ??= {};
  if (value === "") delete cells[columnId];
  else cells[columnId] = value;
  return column;
}

export function initializeRow(board: BoardData, rowId: string, command: Extract<Command, {type: "createProject" | "createTask"}>) {
  assignGroup(board, rowId, command.groupId);
  for (const [columnId, value] of Object.entries(command.cells ?? {})) setCell(board, rowId, columnId, value);
}

// Rows which predate manual ordering retain their original relative order.
export function moveRows(board: BoardData, rows: {id: string}[], command: Extract<Command, {type: "moveBoardRows"}>) {
  const {ids, beforeId, groupId} = command;
  const moving = new Set(ids);
  const order = [...new Set([...board.order, ...rows.map(row => row.id)])].filter(id => !moving.has(id));
  const at = beforeId ? order.indexOf(beforeId) : order.length;
  if (at === -1) throw new CastleError("Choose a destination outside the selection.", "INVALID_POSITION");
  order.splice(at, 0, ...ids);
  board.order = order;
  for (const id of ids) assignGroup(board, id, groupId);
}

export function copyRow(board: BoardData, rowId: string, newId: string) {
  if (board.cells[rowId]) board.cells[newId] = { ...board.cells[rowId] };
  if (board.cellAttachments?.[rowId]) board.cellAttachments[newId] = { ...board.cellAttachments[rowId] };
  assignGroup(board, newId, board.membership[rowId]);
  const at = board.order.indexOf(rowId);
  if (at !== -1) board.order.splice(at + 1, 0, newId);
}

/** Apply matching rules in display order. The last rule for a given field wins. */
export function applyStatusRules(board: BoardData, actor: Employee, now: string, row: Project | Task, linkedProject?: Project) {
  const task = "assigneeId" in row;
  const updates = new Map(board.rules.filter(rule => rule.when === row.status).map(rule => [rule.field, rule.value]));
  const changes: string[] = [];
  const priority = updates.get("priority") as Priority | undefined;
  if (priority && priority !== row.priority) {
    row.priority = priority;
    changes.push(`priority to ${priority}`);
  }
  const days = updates.get("date");
  if (days !== undefined) {
    const d = new Date(now);
    d.setDate(d.getDate() + Number(days));
    const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
    if (date !== (task ? row.dueDate : row.targetDate)) {
      if (task) row.dueDate = date;
      else row.targetDate = date;
      changes.push(`${task ? "due" : "target"} date to ${date}`);
    }
  }
  const personId = updates.get("person");
  if (actor.role !== "Employee" && personId && personId !== (task ? row.assigneeId : row.ownerId)) {
    if (task) row.assigneeId = personId;
    else row.ownerId = personId;
    const project = task ? linkedProject : row;
    if (project && !project.memberIds.includes(personId)) project.memberIds.push(personId);
    changes.push(task ? "assignee" : "owner");
  }
  return changes;
}
