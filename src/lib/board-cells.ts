import { z } from "zod";
import { CastleError, importColumnTypes, type BoardAction, type BoardColumn, type StandaloneBoard, type StandaloneRow } from "./domain";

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

export function validateColumn(column: BoardColumn, importing = false) {
  if (column.builtin || column.formula !== undefined || !importColumnTypes.has(column.type) ||
      (column.id === "name" && column.type !== "text")) {
    throw new CastleError("Choose a supported board column type. The item name must stay text.", "INVALID_COLUMN");
  }
  if (column.type === "label") {
    const options = column.options ?? [];
    if ((!importing && !options.length) || options.length > 100 || new Set(options).size !== options.length ||
        (column.colors?.length ?? 0) > 100) {
      throw new CastleError("Choose 1 to 100 distinct labels for “" + column.name + "”.", "INVALID_COLUMN");
    }
  }
}

export function setValue(row: StandaloneRow, column: BoardColumn, value: string) {
  if (value.length > 32000 || !validStandaloneCell(column, value)) {
    throw new CastleError("Check the value for “" + column.name + "” on “" + row.cells.name.slice(0, 60) + "”.", "INVALID_CELL");
  }
  if (value === "") delete row.cells[column.id];
  else row.cells[column.id] = value;
}

export function updateColumn(
  board: StandaloneBoard, current: BoardColumn, {column, labelMap}: Extract<BoardAction,{kind:"updateColumn"}>,
) {
  validateColumn(column);
  const renames = new Map(Object.entries(labelMap ?? {}));
  for (const [from, to] of renames) {
    if (current.type !== "label" || column.type !== "label" ||
        !current.options?.includes(from) || !column.options?.includes(to)) {
      throw new CastleError("Check the label names before saving.", "INVALID_COLUMN");
    }
  }
  // Preserve the stored strings, including multiline text and leading zeros.
  // Reject the entire conversion if any value (even an archived one) would be lost.
  if (current.type !== column.type || column.type === "label") {
    for (const row of board.rows) {
      const old = row.cells[current.id];
      if (!old) continue;
      let value = renames.get(old) ?? old;
      if (column.type === "tags" && !list(value)) value = JSON.stringify([value]);
      setValue(row, column, value);
    }
  }
  board.columns[board.columns.indexOf(current)] = column;
}
