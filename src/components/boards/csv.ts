import { z } from "zod";
import { commandSchema, priorities, statuses, type BoardColumn, type Command, type Workspace } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { accessibleProjects, localDay, noProjectLabel } from "../work/work-logic";
import type { BoardKind } from "./types";
import { packList, safeLink } from "./column-values";

export type CsvFile = {headers: string[]; rows: string[][]};
type ImportCommand = Extract<Command,{type:"createTask"|"createProject"}>;

// Keep quoted commas, escaped quotes and embedded line breaks inside one field.
export function parseCsv(raw: string): CsvFile {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "", quoted = false, closed = false;
  for (let index = 0; index <= text.length; index++) {
    const char = text[index] ?? "\n";
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[index+1] === '"') { field += '"'; index++; }
      else { quoted = false; closed = true; }
    } else if (char === "," || char === "\n") {
      record.push(field.trim());
      field = "";
      closed = false;
      if (char === "\n") {
        if (record.some(Boolean)) {
          if (records.length && record.length !== records[0].length) {
            throw new Error("Row " + (records.length + 1) + " has " + record.length + " columns. Expected " + records[0].length + ".");
          }
          records.push(record);
        }
        record = [];
      }
    } else if (char === '"' && !field && !closed) quoted = true;
    else if (char === '"' || closed) throw new Error("Check the quotes in row " + (records.length + 1) + ".");
    else field += char;
  }
  if (quoted) throw new Error("The file ends inside a quoted cell.");
  if (records.length < 2) throw new Error("Include column headings and at least one row of data.");
  const [headers, ...rows] = records;
  return {headers,rows};
}

const customTypes = new Set([
  "text","long-text","doc","location","phone","country","email","link","tags","color","hour","week",
  "numbers","checkbox","status","priority","label","dropdown","rating","timeline","date","people",
]);

export function importFields(kind: BoardKind, columns: BoardColumn[]) {
  const fields = columns.filter(c => c.builtin
    ? c.id !== "progress" && !(c.id === "effort" && kind === "projects")
    : customTypes.has(c.type));
  return [...fields,{id:"description",name:"Description",type:"long-text",width:180,builtin:true}];
}

const lower = (s: string) => s.trim().toLowerCase();
export function mapHeaders(headers: string[], fields: BoardColumn[]) {
  const aliases = new Map(Object.entries({
    name:"name","item name":"name",item:"name",title:"name","task name":"name",
    "project name":fields.some(c => c.id === "project") ? "project" : "name",
    owner:"person",person:"person","assigned to":"person",assignee:"person","project owner":"person",
    status:"status", priority:"priority", date:"date", "due date":"date","target date":"date", deadline:"date",
    hours:"effort", effort:"effort","estimated hours":"effort", members:"members",
  }));
  return headers.map(header => {
    const label = lower(header);
    return fields.find(c => lower(c.name) === label)?.id ?? fields.find(c => c.id === aliases.get(label))?.id ?? "";
  });
}

function match(label: string, value: string, choices: string[]) {
  const result = choices.find(c => lower(c) === lower(value));
  if (!result) throw new Error(label + " must match one of " + choices.join(", ") + ".");
  return result;
}

function split(value: string) {
  return [...new Set(value.split(/[,;]/).map(s => s.trim()).filter(Boolean))];
}

function resolve(label: string, value: string, choices: {name:string; id:string; email?:string}[]) {
  const matches = choices.filter(c => c.id === value || lower(c.name) === lower(value) ||
    (c.email && lower(c.email) === lower(value)));
  if (matches.length !== 1) throw new Error(label + " “" + value + "” " +
    (matches.length ? "is ambiguous. Use an ID." : "wasn't found."));
  return matches[0].id;
}

function customValue(column: BoardColumn, text: string, person: (name: string) => string) {
  const validDate = (v: string) => z.string().date().safeParse(v).success;
  // Castle escapes leading signs in exported spreadsheets.
  if (column.type === "phone" || column.type === "numbers") text = text.replace(/^'(?=[+-])/,"");
  switch (column.type) {
    case "people": return packList(split(text).map(person));
    case "tags": return packList(split(text));
    case "status": case "priority": case "label": return match(column.name,text,column.options ?? []);
    case "dropdown": return packList(split(text).map(s => match(column.name,s,column.options ?? [])));
    case "numbers": if (Number.isFinite(+text)) return String(+text); break;
    case "checkbox":
      if (/^(1|yes|true|checked)$/i.test(text)) return "true";
      if (/^(0|no|false|unchecked)$/i.test(text)) return "false";
      break;
    case "rating": if (/^[0-5]$/.test(text)) return text; break;
    case "date": if (validDate(text)) return text; break;
    case "timeline": {
      const [start,end,...extra] = text.split(/\s*(?:\/|–|—|\s-\s)\s*/);
      if (!extra.length && validDate(start) && validDate(end) && start <= end) return start + "/" + end;
      break;
    }
    case "hour": if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) return text; break;
    case "week": if (/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(text)) return text; break;
    case "color": if (/^#[\da-f]{6}$/i.test(text)) return text; break;
    case "phone": if (/^[+\d() .-]{3,30}$/.test(text)) return text; break;
    case "email": if (z.string().email().safeParse(text)) return text; break;
    case "link": {
      const url = safeLink(text);
      if (url) return packList([url,""]);
      break;
    }
    default: return text;
  }
  throw new Error("Check the value for “" + column.name + "”.");
}

export function prepareImport(kind: BoardKind, rows: string[][], mapping: string[], workspace: Workspace, projectId: string | null) {
  const people = workspace.employees.filter(isActiveMember);
  const viewer = people.find(e => e.id === workspace.viewerId);
  if (!viewer || viewer.role === "Employee") throw new Error("A manager or administrator can import rows.");
  if (!mapping.includes("name")) throw new Error("Choose the column with the " + kind.slice(0,-1) + " name.");
  const used = mapping.filter(Boolean);
  if (new Set(used).size !== used.length) throw new Error("Choose a different board column for each heading.");
  const projects = accessibleProjects(workspace.projects,viewer.role,viewer.id);
  const project = (value: string | undefined) => {
    if (value && lower(value) === lower(noProjectLabel)) return null;
    const selected = value || projectId;
    return selected ? resolve("Project",selected,projects) : null;
  };
  const person = (s: string) => resolve("Person",s,people);
  const custom = importFields(kind,workspace.boards[kind].columns).filter(c => !c.builtin);
  return rows.map((row,index): ImportCommand => {
    try {
      const values = Object.fromEntries(mapping.map((key,i) => [key,row[i]]));
      const cells: Record<string,string> = {};
      for (const c of custom) if (values[c.id]) cells[c.id] = customValue(c,values[c.id],person);
      const who = values.person ? person(values.person) : viewer.id;
      const date = values.date || localDay();
      if (!values.name) throw new Error("A name is required.");
      const common = {
        description: values.description ?? "",
        status: match("Status",values.status || "To Do", [...statuses]),
        priority: match("Priority",values.priority || "Medium", [...priorities]),
      };
      const candidate = kind === "tasks"
        ? {type:"createTask", cells, input:{
          ...common, title:values.name, assigneeId:who, dueDate:date,
          effort:Number((values.effort || "1").replace(/\s*h(?:ours?)?$/i,"")),
          projectId:project(values.project),
        }}
        : {type:"createProject", cells, input:{
          ...common, name:values.name, ownerId:who, targetDate:date, color:"#8d68f5",
          memberIds:[...new Set([who,...split(values.members ?? "").map(person)])],
        }};
      const parsed = commandSchema.safeParse(candidate);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new Error(String(issue.path.at(-1) ?? "Value") + " · " + issue.message);
      }
      if (parsed.data.type === "createTask" || parsed.data.type === "createProject") return parsed.data;
      throw new Error("The row could not be converted.");
    } catch (err) {
      throw new Error("Row " + (index+2) + " · " + (err instanceof Error ? err.message : "Check this row."));
    }
  });
}
