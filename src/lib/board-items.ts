import { CastleError, type BoardAction, type Command, type StandaloneBoard, type StandaloneRow } from "./domain";
import { setValue } from "./board-cells";
import { recordBoardActivity } from "./board-updates";

export type ItemAction = Extract<BoardAction, { rowIds: string[] } | { kind: "saveItem" }>;

function findItem(board: StandaloneBoard, id: string) {
  const row = board.rows.find(item => item.id === id);
  if (!row) throw new CastleError("Item could not be found.", "NOT_FOUND", 404);
  return row;
}

function active(row: StandaloneRow) {
  if (row.archived) throw new CastleError("Restore the archived item before editing it.", "ARCHIVED", 409);
  return row;
}

function columnFor(board: StandaloneBoard, id: string) {
  const column = board.columns.find(field => field.id === id);
  if (!column) throw new CastleError("Column could not be found.", "NOT_FOUND", 404);
  return column;
}

// Inline edits can safely follow unrelated updates. Compare only the original
// cell, treating a missing sparse value the same as an empty input.
export function editCell(board: StandaloneBoard, command: Extract<Command, {type:"editBoardItem"}>, actorId:string, now:string) {
  const row = active(findItem(board, command.rowId));
  const column = columnFor(board, command.columnId);
  if (command.expectedValue !== undefined && (row.cells[column.id] ?? "") !== command.expectedValue) {
    throw new CastleError("This cell has changed. Refresh the board before editing it again.", "STALE_CELL", 409);
  }
  setValue(row, column, command.value);
  recordBoardActivity(row,actorId,now,"Updated "+column.name+".");
}

function checkGroup(board: StandaloneBoard, id?: string) {
  if (id && !board.groups.some(g => g.id === id)) throw new CastleError("Group could not be found.", "NOT_FOUND", 404);
}

function setGroup(row: StandaloneRow, id?: string) {
  if (id) row.groupId = id;
  else delete row.groupId;
}

function checkRoom(board: StandaloneBoard, count: number) {
  if (board.rows.length + count > 5000) {
    throw new CastleError("A board can hold 5,000 items including archived items.", "ROW_LIMIT");
  }
}

function saveItem(board: StandaloneBoard, action: Extract<ItemAction,{kind:"saveItem"}>) {
  const {rowId, name, cells, parentId} = action;
  const row: StandaloneRow = rowId ? active(findItem(board, rowId)) : {id: crypto.randomUUID(), cells: {name}};
  if (!rowId) checkRoom(board, 1);
  if (rowId && parentId && parentId !== row.parentId) {
    throw new CastleError("The parent item has changed. Reopen this item.", "STALE_BOARD", 409);
  }
  if (parentId) row.parentId = parentId;
  if (row.parentId) {
    const parent = active(findItem(board, row.parentId));
    if (parent.parentId) throw new CastleError("Subitems cannot contain more subitems.", "INVALID_PARENT");
    setGroup(row, parent.groupId);
  } else {
    checkGroup(board, action.groupId);
    setGroup(row, action.groupId);
    if (rowId) {
      for (const child of board.rows) if (child.parentId === rowId) setGroup(child, action.groupId);
    }
  }
  row.cells.name = name;
  for (const [id, value] of Object.entries(cells)) {
    if (id === "name") throw new CastleError("Use the item name field to set the name.", "INVALID_COLUMN");
    setValue(row, columnFor(board, id), value);
  }
  if (!rowId) board.rows.push(row);
  return row;
}

// Duplicate only active items. A copied child points to the copy of its parent
// if that parent was included, or stays under its existing parent otherwise.
export function duplicateItems(board: StandaloneBoard, items: StandaloneRow[], groupId?: string) {
  const originals = items.filter(item => !item.archived);
  checkRoom(board, originals.length);
  const copies = new Map(originals.map(row => [row.id, crypto.randomUUID()]));
  for (const row of originals) {
    const copy = structuredClone(row);
    copy.id = copies.get(row.id)!;
    if (copy.parentId) copy.parentId = copies.get(copy.parentId) ?? copy.parentId;
    if (groupId) copy.groupId = groupId;
    board.rows.push(copy);
  }
}

export function editItems(board: StandaloneBoard, action: ItemAction, actorId: string, createdAt: string) {
  const log = (row:StandaloneRow,text:string)=>recordBoardActivity(row,actorId,createdAt,text);
  if (action.kind === "saveItem") {
    const row = saveItem(board, action);
    log(row,action.rowId ? "Edited this item." : "Created this item.");
    if (row.parentId && !action.rowId) log(findItem(board,row.parentId),"Added a subitem.");
    return row;
  }

  const selected = new Set(action.rowIds);
  const rows = board.rows.filter(r => selected.has(r.id));
  if (rows.length !== selected.size) throw new CastleError("One or more items no longer exist.", "NOT_FOUND", 404);
  if (action.kind !== "deleteItems" && action.kind !== "restoreItems") rows.forEach(active);
  if (action.kind === "setCells") {
    const column = columnFor(board, action.columnId);
    if (new TextEncoder().encode(action.value).length * rows.length > 2 * 1024 * 1024) {
      throw new CastleError("Select fewer items or enter a shorter value.", "TOO_LARGE", 413);
    }
    for (const row of rows) {
      setValue(row, column, action.value);
      log(row,"Updated "+column.name+".");
    }
    return;
  }

  const linked = (row: StandaloneRow) => selected.has(row.id) || (!!row.parentId && selected.has(row.parentId));
  switch (action.kind) {
    case "deleteItems":
      board.rows = board.rows.filter(row => !linked(row));
      return;
    case "archiveItems":
      for (const row of board.rows) {
        if (!linked(row) || row.archived) continue;
        row.archived = true;
        log(row,"Archived this item.");
        if (row.parentId && selected.has(row.parentId)) row.archivedWithParent = true;
      }
      return;
    case "restoreItems": {
      const archived = new Set(board.rows.filter(row => row.archived).map(row => row.id));
      for (const row of rows) {
        if (!row.archived) throw new CastleError("That item is no longer archived.", "STALE_BOARD", 409);
        if (row.parentId && !selected.has(row.parentId) && archived.has(row.parentId)) {
          throw new CastleError("Restore the parent item first.", "ARCHIVED", 409);
        }
      }
      for (const row of board.rows) {
        if (selected.has(row.id) || (row.archivedWithParent && linked(row))) {
          delete row.archived;
          delete row.archivedWithParent;
          log(row,"Restored this item.");
        }
      }
      return;
    }
    case "duplicateItems":
      duplicateItems(board, board.rows.filter(linked));
      return;
    case "moveItems": {
      const {beforeId, groupId} = action;
      checkGroup(board, groupId);
      const moving = board.rows.filter(linked);
      const remaining = board.rows.filter(row => !linked(row));
      const index = beforeId === undefined ? remaining.length :
        remaining.findIndex(row => row.id === beforeId && row.groupId === groupId && !row.archived);
      if (index < 0) throw new CastleError("The drop location changed. Choose a different item.", "STALE_BOARD", 409);
      for (const row of moving) {
        if (row.parentId && !selected.has(row.parentId)) delete row.parentId;
        setGroup(row, groupId);
        log(row,"Moved this item.");
      }
      remaining.splice(index, 0, ...moving);
      board.rows = remaining;
      return;
    }
  }
}
