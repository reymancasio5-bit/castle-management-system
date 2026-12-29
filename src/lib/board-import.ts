import { fullPage, hasPage } from "./page-access";
import {
  CastleError, type BoardAction, type BoardColumn, type BoardImportCommand, type Command,
  type Employee, type StandaloneBoard, type StandaloneRow, type Workspace,
} from "./domain";
import { updateColumn, validateColumn, validStandaloneCell } from "./board-cells";
import { duplicateItems, editCell, editItems } from "./board-items";
import { postBoardUpdate } from "./board-updates";
import { refreshAutomationColumns, setAutomations } from "./board-automations";

export { validStandaloneCell } from "./board-cells";
type BoardCommand = Extract<Command, {type:"importBoard" | "createBoard"} | {boardId:string}>;

export function canManage(board: StandaloneBoard, viewer: Employee) {
  return hasPage(viewer, "board") && (board.ownerId === viewer.id || fullPage(viewer, "board"));
}

export function visibleStandaloneBoards(state: Workspace, viewer: Employee) {
  if (!hasPage(viewer, "board")) return;
  return state.boards.standalone;
}

function validateImport(command: BoardImportCommand) {
  if (command.columns[0].id !== "name" || command.columns[0].type !== "text") {
    throw new CastleError("Choose a text column for item names.", "INVALID_COLUMN");
  }
  for (const column of command.columns) validateColumn(column, true);
  const columns = new Map(command.columns.map(column => [column.id, column]));
  const groups = new Set(command.groups.map(group => group.id));
  const rows = new Map(command.rows.map(row => [row.id, row]));
  for (const [index, row] of command.rows.entries()) {
    if (row.groupId && !groups.has(row.groupId)) {
      throw new CastleError("Group could not be found.", "NOT_FOUND", 404);
    }
    if (!row.cells.name?.trim()) {
      throw new CastleError("Enter a name for item " + (index + 1) + ".", "INVALID_CELL");
    }
    if (row.parentId) {
      const parent = rows.get(row.parentId);
      if (!parent || parent.parentId || parent.groupId !== row.groupId) {
        throw new CastleError("A subitem must belong to a top-level item in its own group.", "INVALID_PARENT");
      }
    }
    for (const [id, value] of Object.entries(row.cells)) {
      const column = columns.get(id);
      if (!column) throw new CastleError("A cell has no matching column.", "INVALID_COLUMN");
      if (!validStandaloneCell(column, value)) {
        throw new CastleError("Item " + (index + 1) + " · Check the value for “" + column.name + "”.", "INVALID_CELL");
      }
    }
  }
}

function createBoard({id, name, shared}: Extract<BoardCommand,{type:"createBoard"}>, ownerId: string): StandaloneBoard {
  return {
    id, name, ownerId, shared, rows: [],
    groups: [{id:crypto.randomUUID(), name:"New Group", color:"#579bfc"}],
    columns: [
      {id:"name", name:"Item", width:300, type:"text"},
      {id:"status", name:"Status", width:155, type:"label",
        options:["To Do", "In Progress", "Done"], colors:["#797e93", "#fdab3d", "#00c875"]},
      {id:"person", name:"Person", width:140, type:"person-name"},
      {id:"date", name:"Due Date", width:150, type:"date"},
    ],
  };
}

function requireManagement(board: StandaloneBoard, actor: Employee) {
  if (!canManage(board, actor)) {
    throw new CastleError("You don’t have permission to manage this board.", "FORBIDDEN", 403);
  }
}

function requireNewBoard(state: Workspace, id: string) {
  if (state.boards.standalone?.some(board => board.id === id)) {
    throw new CastleError("This board is already saved. Refresh the board list.", "DUPLICATE_IMPORT", 409);
  }
}

function existing<T extends {id:string}>(list: T[], id: string) {
  const item = list.find(entry => entry.id === id);
  if (!item) throw new CastleError("Group or column could not be found.", "NOT_FOUND", 404);
  return item;
}

function insert<T extends {id:string}>(list: T[], item: T, limit: number, index = list.length) {
  if (list.length >= limit) throw new CastleError("This board has reached its limit of " + limit + ".", "BOARD_LIMIT");
  if (list.some(entry => entry.id === item.id)) throw new CastleError("That ID already exists.", "DUPLICATE_ID", 409);
  list.splice(index, 0, item);
}

function move<T extends {id:string}>(list: T[], id: string, beforeId?: string) {
  const entry = existing(list, id);
  if (id === beforeId) return;
  const target = beforeId && existing(list, beforeId);
  list.splice(list.indexOf(entry), 1);
  list.splice(target ? list.indexOf(target) : list.length, 0, entry);
}

function copyName(name: string) {
  return name.slice(0, 173).replace(/[\uD800-\uDBFF]$/, "") + " (Copy)";
}

function editableColumn(board: StandaloneBoard, id: string): BoardColumn {
  if (id === "name") throw new CastleError("The item name must remain the first column.", "INVALID_COLUMN");
  return existing(board.columns, id);
}

function updateStructure(board: StandaloneBoard, action: Exclude<BoardAction, {rowIds:string[]} |
  {kind:"saveItem" | "postUpdate" | "duplicateBoard" | "deleteBoard" | "setAutomations"}>) {
  const {columns, groups, rows} = board;
  switch (action.kind) {
    case "addColumn":
      validateColumn(action.column);
      insert(columns, action.column, 512);
      return refreshAutomationColumns(board, action.column.id);
    case "updateColumn":
      updateColumn(board, existing(columns, action.column.id), action);
      return refreshAutomationColumns(board, action.column.id, action.labelMap);
    case "moveColumn":
      editableColumn(board, action.columnId);
      if (action.beforeId) editableColumn(board, action.beforeId);
      return move(columns, action.columnId, action.beforeId);
    case "duplicateColumn": {
      const source = existing(columns, action.columnId);
      const copy = {...structuredClone(source), id:crypto.randomUUID(), name:copyName(source.name)};
      insert(columns, copy, 512, columns.indexOf(source) + 1);
      for (const row of rows) {
        if (Object.hasOwn(row.cells, source.id)) row.cells[copy.id] = row.cells[source.id];
      }
      return;
    }
    case "deleteColumn": {
      const column = editableColumn(board, action.columnId);
      columns.splice(columns.indexOf(column), 1);
      for (const row of rows) delete row.cells[column.id];
      return;
    }
    case "addGroup": case "updateGroup": {
      const {group} = action;
      if (!/^#[a-f0-9]{6}$/i.test(group.color)) throw new CastleError("Choose a valid group color.", "INVALID_GROUP");
      if (action.kind === "addGroup") return insert(groups, group, 5000);
      groups[groups.indexOf(existing(groups, group.id))] = group;
      return;
    }
    case "moveGroup":
      return move(groups, action.groupId, action.beforeId);
    case "duplicateGroup": {
      const source = existing(groups, action.groupId);
      const copy = {...source, id:crypto.randomUUID(), name:copyName(source.name)};
      insert(groups, copy, 5000, groups.indexOf(source) + 1);
      return duplicateItems(board, rows.filter(row => row.groupId === source.id), copy.id);
    }
    case "deleteGroup": {
      const group = existing(groups, action.groupId);
      groups.splice(groups.indexOf(group), 1);
      for (const row of rows) if (row.groupId === group.id) delete row.groupId;
      return;
    }
  }
}

// The workspace command handler has already verified the actor and cloned the state.
// Both the demo store and PostgreSQL apply each command against the latest copy.
export function changeStandaloneBoard(state: Workspace, actor: Employee, command: BoardCommand, now: string) {
  if (command.type === "createBoard" || command.type === "importBoard") {
    requireNewBoard(state, command.id);
    const boards = state.boards.standalone ??= [];
    if (command.type === "createBoard") boards.push(createBoard(command, actor.id));
    else {
      validateImport(command);
      const { id, name, shared, columns, groups, rows } = command;
      boards.push({ id, name, shared, columns, groups, rows, ownerId: actor.id });
    }
    return;
  }

  const board = visibleStandaloneBoards(state, actor)?.find(board => board.id === command.boardId);
  if (!board) throw new CastleError("Board could not be found.", "NOT_FOUND", 404);
  const revision = board.revision ?? 0;
  let saved: StandaloneRow | undefined;
  if (command.type === "changeBoard" && command.revision !== undefined && command.revision !== revision) {
    throw new CastleError("This board has changed. Refresh and try again.", "STALE_BOARD", 409);
  }
  if (command.type === "renameBoard") {
    requireManagement(board, actor);
    board.name = command.name;
  } else if (command.type === "addBoardItem") {
    editItems(board, {kind:"saveItem", name:command.name, groupId:command.groupId, cells:{}}, actor.id, now);
  } else if (command.type === "editBoardItem") {
    editCell(board, command, actor.id, now);
  } else {
    const {action} = command;
    if (action.kind === "postUpdate") {
      // Older clients address an imported post by its original row-local index.
      const row = board.rows.find(item=>item.id===action.rowId);
      if (!row) throw new CastleError("Item could not be found.","NOT_FOUND",404);
      postBoardUpdate(state,board,row,actor,now,action.body,action.parentIndex);
    } else if ("rowIds" in action || action.kind === "saveItem") {
      saved = editItems(board, action, actor.id, now);
      if (action.kind === "deleteItems") {
        const kept = new Set(board.rows.map(row=>row.id));
        if (board.queuedTasks) board.queuedTasks = board.queuedTasks.filter(job => kept.has(job.rowId));
        state.notifications = state.notifications.filter(n=>n.boardId!==board.id || (n.rowId && kept.has(n.rowId)));
      }
    } else {
      requireManagement(board, actor);
      if (action.kind === "deleteBoard") {
        state.notifications = state.notifications.filter(n=>n.boardId!==board.id);
        state.boards.standalone = state.boards.standalone!.filter(item => item.id !== board.id);
        return;
      }
      if (action.kind === "duplicateBoard") {
        requireNewBoard(state, action.id);
        const copy = structuredClone(board);
        copy.automations = [];
        delete copy.queuedTasks;
        state.boards.standalone!.push({...copy, id:action.id, name:action.name,
          ownerId:actor.id, shared:true, revision:0});
        return;
      }
      if (action.kind === "setAutomations") setAutomations(state, board, actor, action.automations, command.revision);
      else updateStructure(board, action);
    }
  }
  board.revision = revision + 1;
  return saved;
}
