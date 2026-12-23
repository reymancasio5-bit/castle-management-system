import { z } from "zod";
import { fullPage, hasPage } from "./page-access";
import {
  CastleError, importColumnTypes, type BoardColumn, type BoardImportCommand, type Command,
  type Employee, type StandaloneBoard, type Workspace,
} from "./domain";

type BoardCommand = BoardImportCommand | Extract<Command, { boardId: string }>;

function canManage(board: StandaloneBoard, viewer: Employee) {
  return board.ownerId === viewer.id || viewer.role === "Administrator" || (board.shared && fullPage(viewer, "board"));
}

export function visibleStandaloneBoards(state: Workspace, viewer: Employee) {
  if (!hasPage(viewer, "board")) return;
  return state.boards.standalone?.filter(board => board.shared || canManage(board, viewer));
}

const date = z.iso.date();
const email = z.email();

function list(value: string): string[] | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed) && parsed.every(item => typeof item === "string")) return parsed;
  } catch { /* A link can also be a plain URL. */ }
}

export function validStandaloneCell(column: BoardColumn, value: string): boolean {
  if (column.id === "name") return !!value.trim();
  if (!value) return true;
  switch (column.type) {
    case "date": return date.safeParse(value).success;
    case "email": return email.safeParse(value).success;
    case "numbers": return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value));
    case "checkbox": return value === "true" || value === "false";
    case "label": return column.options?.includes(value) ?? false;
    case "tags": return list(value)?.every(tag => tag.trim()) ?? false;
    case "link": {
      const [url, , ...extra] = list(value) ?? [value];
      return !extra.length && /^https?:\/\//i.test(url) && URL.canParse(url);
    }
    case "text": case "long-text": case "person-name": return true;
    default: return false;
  }
}

function validateImport(command: BoardImportCommand) {
  if (command.columns[0].id !== "name" || command.columns[0].type !== "text") {
    throw new CastleError("Choose a text column for item names.", "INVALID_COLUMN");
  }
  for (const column of command.columns) {
    if (column.builtin || column.formula !== undefined || !importColumnTypes.has(column.type)) {
      throw new CastleError("Choose a supported board column type.", "INVALID_COLUMN");
    }
    if (column.type === "label") {
      const options = column.options ?? [];
      if (options.length > 100 || new Set(options).size !== options.length) {
        throw new CastleError("Choose up to 100 distinct labels for “" + column.name + "”.", "INVALID_COLUMN");
      }
    }
  }
  const columns = new Map(command.columns.map(column => [column.id, column]));
  const groups = new Set(command.groups.map(group => group.id));
  for (const [index, row] of command.rows.entries()) {
    if (row.groupId && !groups.has(row.groupId)) {
      throw new CastleError("Group could not be found.", "NOT_FOUND", 404);
    }
    if (!row.cells.name?.trim()) {
      throw new CastleError("Enter a name for item " + (index + 1) + ".", "INVALID_CELL");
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

// The workspace command handler has already verified the actor and cloned the state.
export function changeStandaloneBoard(state: Workspace, actor: Employee, command: BoardCommand) {
  if (command.type === "importBoard") {
    if (state.boards.standalone?.some(board => board.id === command.id)) {
      throw new CastleError("This board is already saved. Refresh the board list.", "DUPLICATE_IMPORT", 409);
    }
    validateImport(command);
    const { id, name, shared, columns, groups, rows } = command;
    (state.boards.standalone ??= []).push({ id, name, shared, columns, groups, rows, ownerId: actor.id });
    return;
  }

  const board = visibleStandaloneBoards(state, actor)?.find(board => board.id === command.boardId);
  if (!board) throw new CastleError("Board could not be found.", "NOT_FOUND", 404);
  if (command.type === "renameBoard") {
    if (!canManage(board, actor)) {
      throw new CastleError("You don’t have permission to rename this board.", "FORBIDDEN", 403);
    }
    board.name = command.name;
  } else if (command.type === "addBoardItem") {
    if (board.rows.length >= 5000) throw new CastleError("This board already has 5,000 items.", "ROW_LIMIT");
    const { name, groupId } = command;
    if (groupId && !board.groups.some(group => group.id === groupId)) {
      throw new CastleError("Group could not be found.", "NOT_FOUND", 404);
    }
    board.rows.push({ id: crypto.randomUUID(), cells: { name }, ...(groupId ? { groupId } : {}) });
  } else {
    const row = board.rows.find(row => row.id === command.rowId);
    const column = board.columns.find(column => column.id === command.columnId);
    if (!row || !column) throw new CastleError("Item or column could not be found.", "NOT_FOUND", 404);
    if (!validStandaloneCell(column, command.value)) {
      throw new CastleError("Check the value for “" + column.name + "”.", "INVALID_CELL");
    }
    if (command.value === "") delete row.cells[column.id];
    else row.cells[column.id] = command.value;
  }
}
