import { z } from "zod";
import { validStandaloneCell } from "@/lib/board-import";
import { commandSchema, type BoardColumn, type BoardImportCommand } from "@/lib/domain";
import { packList, safeLink } from "./column-values";
import type { StructuredSheet } from "./import-structure";
import { accents, labelColor } from "./types";

export const newTypes = {
  text: "Text", "long-text": "Long text", "person-name": "People (names)", label: "Labels", tags: "Tags", date: "Date",
  link: "Link", numbers: "Number", checkbox: "Checkbox", email: "Email",
} as const;
export const groupField = "@group";
type DateOrder = "dmy" | "mdy";
export type ImportOptions = {
  id: string; name: string; mapping: string[]; shared: boolean;
  dateOrder: DateOrder; includeUpdates: boolean;
};

const localDate = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/;
const metadata = /^(?:creation date|created by|item(?:\/subitem)? (?:parent )?(?:link|id\b.*)|subitems?|parent id|mistake files)$/i;
const idField = /(?:\bid\b|identifier|编号|編號|号码|電話|电话|邮编|phone|zip code|postal code|code\b)/i;
const titleField = /^(?:name|item|task|title|item\/subitem|(?:item|task|project)[ _-](?:name|title)|标题|標題|任务|任務|名称|名稱|项目名称|項目名稱|任务名称|任務名稱)$/i;
const email = z.email();

function dateOrderOf(sheet: StructuredSheet): DateOrder {
  if (sheet.source === "Plaky") return "dmy";
  for (const row of sheet.rows) {
    for (const value of row) {
      const parts = localDate.exec(value);
      if (parts && +parts[1] > 12) return "dmy";
      if (parts && +parts[2] > 12) return "mdy";
    }
  }
  return "dmy";
}

// Parse calendar values directly, without the browser's locale or time zone.
function asDate(value: string, order: DateOrder) {
  const iso = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(value);
  const parts = localDate.exec(value);
  if (!iso && !parts) return;
  const year = iso?.[1] ?? parts![3];
  const month = iso?.[2] ?? parts![order === "dmy" ? 2 : 1];
  const day = iso?.[3] ?? parts![order === "dmy" ? 1 : 2];
  const formatted = year + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0");
  const check = new Date(formatted + "T00:00:00Z");
  if (Number.isFinite(check.getTime()) && check.toISOString().startsWith(formatted)) return formatted;
}

function inferType(header: string, values: string[], order: DateOrder): keyof typeof newTypes {
  if (!values.length) return "text";
  if (values.every(v => /^https?:\/\//i.test(v) && !!safeLink(v))) return "link";
  if (idField.test(header)) return "text";
  if (values.every(v => !!asDate(v, order))) return "date";
  if (values.every(v => v.includes("@") && email.safeParse(v).success)) return "email";
  if (values.some(v => v.length > 100 || v.includes("\n"))) return "long-text";
  if (values.every(v => /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v) && String(+v) === v && v.length <= 15)) return "numbers";
  if (values.every(v => /^(true|false)$/i.test(v))) return "checkbox";
  if (/(tags?|channels?|标签|標籤|渠道)/i.test(header) && values.some(v => /[,;，；]/.test(v))) return "tags";
  const unique = new Set(values);
  const categorical = /(?:status|stage|priority|team|type|category|状态|狀態|类型|分组|优先级)/i.test(header);
  if (unique.size <= 32 && values.every(v => v.length <= 40) &&
      (categorical || (unique.size <= 16 && values.length >= 4 && unique.size * 2 <= values.length))) return "label";
  return "text";
}

function suggestedMapping(sheet: StructuredSheet, order: DateOrder) {
  // The title may follow audit columns, IDs and user-defined fields.
  let primary = sheet.headers.findIndex(header => titleField.test(header));
  if (primary < 0) primary = sheet.headers.findIndex((h, i) => i !== sheet.groupIndex &&
    !idField.test(h) && !metadata.test(h) && sheet.rows.every(row => row[i]));
  if (primary < 0) primary = sheet.headers.findIndex((_, i) => i !== sheet.groupIndex);
  return sheet.headers.map((header, i) => {
    if (i === sheet.groupIndex) return groupField;
    if (i === primary) return "name";
    const values = sheet.rows.map(row => row[i]).filter(Boolean);
    const fills = sheet.labelColors.get(i);
    const colored = sheet.source === "Monday" && fills && fills.size <= 100 &&
      values.every(v => v.length <= 80 && fills.has(v)) && !idField.test(header);
    // A repeated assignee is still a name, even when the export lacks account IDs.
    const people = /^(?:people|persons?|assignees?|assigned[ _-]to|owners?|负责人|負責人|人员|人員|.*专员|.*專員)$/i.test(header) ||
      (sheet.source === "Monday" && /^(?:sales|managers?|contacts?|销售|銷售)$/i.test(header));
    if (people && !colored && values.every(v => v.length <= 180 && !v.includes("\n") &&
        !/^https?:\/\//i.test(v) && !email.safeParse(v).success)) return "new:person-name";
    return "new:" + (colored ? "label" : inferType(header, values, order));
  });
}

export function defaultOptions(sheet: StructuredSheet, fileName: string): ImportOptions {
  const dateOrder = dateOrderOf(sheet);
  const title = sheet.title || fileName.replace(/\.[^.]+$/, "").replace(/_Main table_.+$/i, "").replace(/_\d{10,}$/, "").replaceAll("_", " ");
  return {
    id: crypto.randomUUID(), name: title.trim().slice(0, 180) || "Imported board",
    shared: false, includeUpdates: true, dateOrder, mapping: suggestedMapping(sheet, dateOrder),
  };
}

// Estimate the displayed width for Latin and full-width characters separately.
function fit(value: string) {
  return Math.min(350, 33 + value.replace(/[^\x00-\xff]/g, "  ").length * 7);
}

function newColumn(sheet: StructuredSheet, index: number, id: string, type: string, names: Set<string>): BoardColumn {
  const base = sheet.headers[index].trim().slice(0, 180);
  let name = base;
  for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = base.slice(0, 170) + " (" + suffix + ")";
  names.add(name.toLowerCase());
  const width = type === "person-name" ? 90 : type === "long-text" ? 320 : type === "text" ? 120 : type === "date" ? 135 : type === "email" ? 215 : 105;
  const column: BoardColumn = {id, name, type, width: Math.max(width, fit(name)+16)};
  if (id === "name") column.width = 300;
  else if (type === "text" || type === "tags") {
    const widths = sheet.rows.map(row => row[index]).filter(Boolean).map(fit).sort((a,b) => a-b);
    column.width = Math.max(column.width, widths[Math.floor(widths.length * 0.8)] ?? 0);
  } else if (type === "label") {
    column.options = [...new Set(sheet.rows.map(row => row[index]).filter(Boolean))];
    if (column.options.length > 100 || column.options.some(v => v.length > 180)) {
      throw new Error("Choose text for “" + name + "”. Labels support up to 100 choices of 180 characters each.");
    }
    column.width = Math.max(column.width, ...column.options.map(fit));
    const colors = sheet.labelColors.get(index);
    column.colors = column.options.map(value => colors?.get(value) ?? labelColor(column, value));
  }
  return column;
}

function cellValue(column: BoardColumn, text: string, order: DateOrder, row: number) {
  if (!text) return "";
  let value = text;
  switch (column.type) {
    case "tags": value = packList(text.split(/[,;，；]/).map(s => s.trim()).filter(Boolean)); break;
    case "checkbox":
      if (/^(1|yes|true|checked|是)$/i.test(text)) value = "true";
      if (/^(0|no|false|unchecked|否)$/i.test(text)) value = "false";
      break;
    case "date": value = asDate(text, order) ?? ""; break;
    case "link": value = packList([text, ""]); break;
  }
  if (value && validStandaloneCell(column, value)) return value;
  throw new Error("Row " + row + " · Check the value for “" + column.name + "” or choose Text.");
}

export function planImport(sheet: StructuredSheet, options: ImportOptions) {
  if (!sheet.rows.length) throw new Error("Choose a header with at least one data row below it.");
  if (sheet.rows.length > 5000) throw new Error("Import up to 5,000 rows at once. Split the file into smaller parts.");
  const {mapping} = options;
  const title = mapping.indexOf("name"), groupAt = mapping.indexOf(groupField);
  if (title < 0 || title !== mapping.lastIndexOf("name")) throw new Error("Choose exactly one item name column.");
  if (groupAt !== mapping.lastIndexOf(groupField)) throw new Error("Choose just one group column.");

  // Keep identifiers and export metadata accessible at the right of the board.
  const names = new Set<string>();
  const fields = mapping.flatMap((field, index) => {
    if (!field || field === groupField) return [];
    const type = index === title ? "text" : field.slice(4);
    if (!Object.hasOwn(newTypes, type)) throw new Error("Choose a supported column type.");
    const id = index === title ? "name" : options.id + "-c" + index;
    const column = newColumn(sheet, index, id, type, names);
    const order = index === title ? 0 : metadata.test(sheet.headers[index]) ? 2 : 1;
    return [{index, column, order}];
  }).sort((a,b) => a.order - b.order);
  const groups: BoardImportCommand["groups"] = [];
  const groupIds = new Map<string,string>();
  const normalized = sheet.rows.slice(0, 5).map(row => [...row]);
  const rows: BoardImportCommand["rows"] = sheet.rows.map((row, i) => {
    const number = sheet.rowNumbers[i];
    if (!row[title]?.trim()) throw new Error("Row " + number + " · An item name is required.");
    const group = row[groupAt];
    if (group && !groupIds.has(group)) {
      const id = options.id + "-g" + groups.length;
      groupIds.set(group, id);
      groups.push({id, name: group, color: sheet.groupColors.get(group) ?? accents[groups.length % accents.length]});
    }
    const cells: Record<string,string> = {};
    for (const {column, index} of fields) {
      const value = cellValue(column, row[index], options.dateOrder, number);
      if (value) cells[column.id] = value;
      if (normalized[i] && column.type !== "link" && column.type !== "tags") normalized[i][index] = value;
    }
    const updates = options.includeUpdates && sheet.updates[i]?.length ? sheet.updates[i] : undefined;
    return {id: options.id + "-r" + i, cells, groupId: group ? groupIds.get(group) : undefined, updates};
  });
  // Resolve after every row has an ID. Plaky can export children before their
  // parents, and the chosen grouping column may differ from the original.
  for (const [child, parent] of sheet.parents) {
    if (rows[child].groupId === rows[parent].groupId) rows[child].parentId = rows[parent].id;
  }
  const command: BoardImportCommand = {
    type: "importBoard", id: options.id, name: options.name.trim(), shared: options.shared,
    columns: fields.map(f => f.column), groups, rows,
  };
  const result = commandSchema.safeParse(command);
  if (!result.success) {
    const {path, message} = result.error.issues[0];
    const location = path[0] === "rows" ? "Row " + sheet.rowNumbers[Number(path[1])] : path[0];
    throw new Error(location ? String(location) + " · " + message : message);
  }
  const destinations = fields.map(({index, column}) => ({index, name: column.name}));
  if (groupAt >= 0) destinations.unshift({index: groupAt, name: sheet.headers[groupAt]});
  return {command, normalized, destinations};
}
