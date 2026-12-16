import { z } from "zod";
import { defaultColumnOptions } from "./column-kinds";
import { CastleError, type BoardColumn, type Command, type Project, type Task, type Workspace } from "./domain";
import { packList, readList } from "./workspace-lists";

type ChangeType = Extract<Command, {type:"changeColumnType"}>;
const scalar = new Set(["text","long-text","doc","location","phone","email","numbers","date","week",
  "timeline","hour","checkbox","color","rating","status","priority","label","country","world-clock"]);
const date = z.string().date();

// Only copy ordinary values. In particular, never turn row IDs or votes into
// visible text, or pasted JSON into a file link, vote or workspace reference.
function convert(raw: string, from: string, to: ChangeType["to"], options?: string[]) {
  if (!raw) return "";
  let text = raw;
  if (from==="dropdown" || from==="tags") text=readList(raw).join(", ");
  else if (from==="link") text=readList(raw)[0] ?? "";
  else if (!scalar.has(from)) return "";
  if (!text || text.length>32000) return "";
  const value = text.trim();
  switch (to) {
    case "text": case "long-text": case "doc": case "location": return text;
    case "numbers": return value && Number.isFinite(Number(value)) ? String(Number(value)) : "";
    case "date": {
      const day = from==="timeline" ? value.split("/")[0] : value;
      return date.safeParse(day).success ? day : "";
    }
    case "timeline": return date.safeParse(value).success ? value+"/"+value : "";
    case "week": return /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(value) ? value : "";
    case "hour": return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "";
    case "checkbox": return /^(true|yes|1|checked|done)$/i.test(value) ? "true" : "";
    case "rating": return /^[1-5]$/.test(value) ? value : "";
    case "color": return /^#[a-f\d]{6}$/i.test(value) ? value : "";
    case "phone": return /^[+\d() .-]{3,30}$/.test(value) ? value : "";
    case "email": return z.email().safeParse(value).success ? value : "";
    case "status": case "priority": case "label":
      return options?.find(label=>label.toLowerCase()===value.toLowerCase()) ?? "";
    case "dropdown": case "tags": {
      const values = value.split(",").map(v=>v.trim()).filter(v=>v && (!options || options.includes(v)));
      const packed = packList([...new Set(values)]);
      return packed.length<=32000 ? packed : "";
    }
    case "link": {
      if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return "";
      const packed = packList([value,""]);
      return packed.length<=32000 ? packed : "";
    }
    default: return "";
  }
}

function fieldValue(row: Task | Project, id: string) {
  switch (id) {
    case "date": return "dueDate" in row ? row.dueDate : row.targetDate;
    case "status": return row.status ?? "To Do";
    case "priority": return row.priority ?? "Medium";
    case "effort": return "effort" in row ? String(row.effort) : "";
    default: return "";
  }
}

export function changeColumnType(state: Workspace, command: ChangeType) {
  const {board:kind, columnId, to} = command;
  const board = state.boards[kind];
  const index = board.columns.findIndex(c=>c.id===columnId);
  const current = board.columns[index];
  if (!current) throw new CastleError("This column changed. Reload the board and try again.", "NOT_FOUND", 404);
  if (columnId==="name") throw new CastleError("The item name must stay a text column.", "BUILTIN_COLUMN");
  if (current.type===to) return;

  // Changing types swaps the active definition in place. Each definition owns
  // its own cell IDs, so switching back cannot overwrite an old value or formula.
  const variants = board.variants ??= {};
  const saved = variants[columnId] ?? [];
  const restored = saved.find(c=>c.type===to);
  const next: BoardColumn = restored ?? {
    id: crypto.randomUUID(), type: to, name: current.name, width: current.width,
    options: defaultColumnOptions(to),
  };
  if (!restored) {
    for (const row of state[kind]) {
      const source = current.builtin ? fieldValue(row,current.id) : board.cells[row.id]?.[columnId] ?? "";
      const value = convert(source,current.type,to,next.options);
      if (value) (board.cells[row.id] ??= {})[next.id] = value;
    }
  }
  delete variants[columnId];
  variants[next.id] = [current,...saved.filter(c=>c!==restored)];
  board.columns[index] = {...next, name:current.name, width:current.width};
}
