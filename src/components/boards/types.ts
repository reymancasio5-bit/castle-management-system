import type { BoardColumn, BoardData, Employee, Project, Task, Workspace } from "@/lib/domain";
import { hasPage, pageRole } from "@/lib/page-access";
import { taskAccess } from "@/lib/task-access";
import { accessibleProjects, memberTasks } from "../work/work-logic";

export type { BoardColumn, BoardData };
export type BoardKind = "tasks" | "projects";
export type BoardRow = {
  id:string;
  name:string;
  values:Record<string,string>;
  attachments?: NonNullable<BoardData["cellAttachments"]>[string];
  createdAt:string;
  updatedAt:string;
  editable:boolean;
  task?:Task;
  project?:Project;
};

export const statusColor:Record<string,string> = {
  "To Do":"#a674ec", "In Progress":"#ffb65c", Blocked:"#ef6179", "In Review":"#48b6db", Done:"#24cf93",
  High:"#df5270", Medium:"#579bfc", Low:"#6695a7",
};
// A status or custom label keeps its fill across themes, so the ink follows its luminance.
export function labelStyle(backgroundColor:string) {
  const [red,green,blue]=[1,3,5].map(offset=>{
    const n=Number.parseInt(backgroundColor.slice(offset,offset+2),16)/255;
    return n<=0.04045 ? n/12.92 : ((n+0.055)/1.055)**2.4;
  });
  const luminance=0.2126*red+0.7152*green+0.0722*blue;
  return {backgroundColor,color:luminance>=0.18?"#05081a":"#fff"};
}

const labelPalette = ["#9470dc","#45b99f","#3ca3cc","#ce648e","#6c79bb","#c19768","#e16666"];
export function labelColor(column:BoardColumn,value:string) {
  if(!value)return "#777d94";
  const index=column.options?.indexOf(value)??-1;
  return column.colors?.[index] ?? (Object.hasOwn(statusColor,value)?statusColor[value]:labelPalette[index%labelPalette.length]) ?? "#777d94";
}
export const accents = ["#b366f4","#00d89c","#50b6ed","#ff9d4d","#ef648c","#93a4ff"];

function arrange(rows: BoardRow[], board: BoardData) {
  const positions = new Map(board.order.map((id,index)=>[id,index]));
  return rows.sort((a,b)=>(positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity));
}

export function boardRows(workspace:Workspace, employee:Employee, archived=false, kind:BoardKind="projects") {
  const { id } = employee;
  const workRole = pageRole(employee,"work");
  const projectRole = pageRole(employee,"projects");
  const projectPage = hasPage(employee,"projects");
  const projects = kind === "tasks" || projectPage
    ? accessibleProjects(workspace.projects,kind === "tasks" ? workRole : projectRole,id) : [];
  const activeProjects=new Set(projects.map(project=>project.id));
  const tasks=memberTasks(workspace.tasks,workspace.projects,employee);
  const projectRows = (archived ? workspace.projects.filter(p=>projectPage && p.archived && (projectRole==="Administrator" || p.ownerId===id || p.memberIds.includes(id))) : projects)
    .map((p):BoardRow=>{
      const items=tasks.filter(t=>t.projectId===p.id);
      const done=items.filter(t=>t.status==="Done").length;
      return {id:p.id,project:p,name:p.name,attachments:workspace.boards.projects.cellAttachments?.[p.id],
        editable:projectPage && projectRole!=="Employee",createdAt:p.createdAt ?? "",updatedAt:p.updatedAt ?? "",
        values:{...workspace.boards.projects.cells[p.id],name:p.name,person:p.ownerId,members:JSON.stringify(p.memberIds),
          date:p.targetDate,status:p.status ?? "To Do",priority:p.priority ?? "Medium",description:p.description,
          effort:String(items.reduce((sum,t)=>sum+t.effort,0)),progress:String(items.length?Math.round(done*100/items.length):0)}};
    });
  const taskRows = (archived ? workspace.tasks.filter(t=>hasPage(employee,"work") && t.archived && taskAccess(t,workRole,id,activeProjects)) : tasks)
    .map((t):BoardRow=>{
      const count=t.subtasks.length;
      const progress=t.status==="Done"?100:count?Math.round(t.subtasks.filter(s=>s.done).length*100/count):t.status==="In Review"?80:t.status==="In Progress"?40:0;
      return {id:t.id,task:t,name:t.title,attachments:workspace.boards.tasks.cellAttachments?.[t.id],
        editable:workRole!=="Employee" || t.assigneeId===id,createdAt:t.createdAt,updatedAt:t.updatedAt,
        values:{...workspace.boards.tasks.cells[t.id],name:t.title,person:t.assigneeId,date:t.dueDate,project:t.projectId ?? "",
          status:t.status,priority:t.priority,description:t.description,effort:String(t.effort),progress:String(progress)}};
    });
  return { tasks:arrange(taskRows,workspace.boards.tasks), projects:arrange(projectRows,workspace.boards.projects) };
}

export type Filter = {key:string;op:string;value:string};
export type Sort = {key:string;desc:boolean};
export type ViewSettings = {
  search:string;person:string;priority:string;status:string;deadline:string;project:string;
  rules:Filter[];any:boolean;sort:Sort[];groupBy:string;hidden:string[];pinned:string[];
};
export const emptySettings:ViewSettings = {search:"",person:"",priority:"",status:"",deadline:"",project:"",
  rules:[],any:false,sort:[],groupBy:"status",hidden:[],pinned:[]};
export const modes = ["Main table","Kanban","Calendar","Timeline","Dashboard"] as const;
export type ViewMode = typeof modes[number];
export type SavedView = {name:string;settings:ViewSettings;mode:ViewMode};
export type DisplayValue = (row:BoardRow,key:string)=>string;
export type Edit = (id:string,key:string,value:string)=>Promise<void>;
