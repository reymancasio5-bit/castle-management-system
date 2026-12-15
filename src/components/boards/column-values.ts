import type { Employee } from "@/lib/domain";
import type { BoardColumn, BoardRow } from "./types";
import { calculate } from "./formula";

export type BoardCell = {
  column: BoardColumn;
  value: string;
  row: BoardRow;
  rows: BoardRow[];
  related: BoardRow[];
  columns: BoardColumn[];
};

type CellDisplay = BoardCell & { viewerId: string; people: Employee[] };

export function readList(value: string): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === "string");
  } catch { /* Plain, pasted values can stand alone. */ }
  return [value];
}

export function packList(list: string[]): string {
  return list.length ? JSON.stringify(list) : "";
}

export function safeLink(url: string) {
  try {
    const target = new URL(url);
    return ["https:", "http:"].includes(target.protocol) ? target.href : undefined;
  } catch {
    return undefined;
  }
}

export function showClock(zone: string, now = new Date()) {
  if (!zone) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: zone, hour: "numeric", minute: "2-digit", timeZoneName: "short",
    }).format(now);
  } catch {
    return "";
  }
}

export function readTimer(value: string, now: number) {
  const [elapsed, startedAt] = value.split("/").map(Number);
  const running = Number.isFinite(startedAt) && startedAt > 0;
  const current = running ? Math.max(0, now - startedAt) : 0;
  const ms = Math.max(0, Number.isFinite(elapsed) ? elapsed : 0) + current;
  const parts = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];
  return { ms, running, text: parts.map(n => String(n).padStart(2, "0")).join(":") };
}

export function readAttachments(value: string): { name: string; key: string }[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter(entry => typeof entry?.key === "string" && typeof entry.name === "string");
  } catch { /* Malformed values have no downloadable file. */ }
  return [];
}

// A mirror can point to a linked column or directly to a single item.
export function linkedRows({ column, row, columns, rows, related, value }: BoardCell) {
  const sourceRows = column.type === "dependencies" ? rows : related;
  let ids = readList(value);
  if (column.type === "mirror") {
    const [source] = ids;
    const links = columns.filter(c => c.type === "connect");
    const connection = source ? links.find(c => c.id === source) : links.at(-1);
    ids = connection ? readList(row.values[connection.id]) : [source];
  }
  return sourceRows.filter(item => ids.includes(item.id));
}

export function displayCustom(cell: CellDisplay): string {
  const { value, column, row, rows, columns, people } = cell;
  const name = (id: string) => people.find(person => person.id === id)?.name;
  switch (column.type) {
    case "item-id": return row.id;
    case "auto-number": return String(rows.findIndex(item => item.id === row.id) + 1);
    case "creation-log":
    case "last-updated": {
      const timestamp = column.type === "creation-log" ? row.createdAt : row.updatedAt;
      return timestamp && Number.isFinite(Date.parse(timestamp))
        ? new Date(timestamp).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"}) : "";
    }
    case "checkbox": return value === "true" ? "Checked" : "Unchecked";
    case "people": return readList(value).map(name).filter(Boolean).join(", ");
    case "dropdown":
    case "tags": return readList(value).join(", ");
    case "vote": return String(readList(value).length);
    case "timeline": return value.replace("/", " – ");
    case "link": {
      const [url, title] = readList(value);
      return title || url || "";
    }
    case "connect":
    case "dependencies": return linkedRows(cell).map(item => item.name).join(", ");
    case "mirror": {
      const [, key = "name"] = readList(value);
      return linkedRows(cell).map(item => {
        if (key === "name") return item.name;
        if (key === "person") return name(item.values.person);
        return item.values[key];
      }).filter(v => v && typeof v === "string").join(", ");
    }
    case "formula": {
      const findColumn = (label: string) => columns.find(c => c.name.toLowerCase() === label.toLowerCase());
      return calculate(column.formula ?? "", label => {
        const source = findColumn(label);
        if (!source || source.type === "formula") return undefined;
        const raw = row.values[source.id] ?? "";
        if (source.type === "checkbox") return raw === "true" ? "1" : "0";
        if (source.type === "vote") return String(readList(raw).length);
        return raw;
      });
    }
    case "progress": {
      const checks = columns.filter(c => ["status", "checkbox"].includes(c.type));
      const done = checks.filter(c => /^(done|completed?|finished|true|verified)$/i.test(row.values[c.id] ?? ""));
      return checks.length ? Math.round(100 * done.length / checks.length) + "%" : "";
    }
    case "files": return readAttachments(value).map(file => file.name).join(", ");
    case "world-clock": return showClock(value);
    case "time-tracking": return readTimer(value, Date.now()).text;
    case "button": return "Open item";
    default: return value;
  }
}
