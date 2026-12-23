"use client";

import { pageRole } from "@/lib/page-access";

import { useState } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faArrowUpRightFromSquare, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "../castle-context";
import { MemberOptions } from "../work/member-options";
import { useWorkMutation } from "../work/mutations";
import { accessibleProjects, localDay, noProjectLabel } from "../work/work-logic";
import type { Priority, Status } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import type { BoardKind, ViewSettings } from "./types";
import { defaultProjectId, noProjectFilter } from "./task-project";

export function QuickAdd({kind,defaults,settings,onDetails}:{
  kind:BoardKind;defaults:Record<string,string>;settings:ViewSettings;onDetails:(fields:Record<string,string>)=>void;
}){
  const {workspace,employee}=useCastle();
  const role=pageRole(employee, kind==="tasks" ? "work" : "projects");
  const [open,setOpen]=useState(false);
  const [name,setName]=useState("");
  const {run,error,pending}=useWorkMutation();
  const tasks=kind==="tasks", item=tasks?"task":"project";
  const projects=accessibleProjects(workspace.projects,role,employee.id);
  const [selection,setSelection]=useState<string>();
  const person=role==="Employee"?employee.id:selection??(defaults.person||settings.person||employee.id);
  const valid=workspace.employees.some(p=>p.id===person && isActiveMember(p));
  const status=(defaults.status||settings.status||"To Do") as Status;
  const common={
    status:role==="Employee" && (status==="In Review"||status==="Done")?"To Do" as const:status,
    priority:(defaults.priority || settings.priority || "Medium") as Priority,
    description:"",
  };
  const groupId=defaults.manual || undefined;
  const close=()=>{setOpen(false);setName("");setSelection(undefined);};
  if(!open)return <button className="bd-quickbtn" onClick={()=>setOpen(true)}>+ Add {tasks ? "Task" : "Project"}</button>;
  return <form className="bd-quick" onKeyDown={e=>{if(e.key==="Escape")close();}} onSubmit={async e=>{
    e.preventDefault();
    if(!name.trim() || pending || !valid)return;
    const data=new FormData(e.currentTarget);
    const ownerId=person;
    const date=String(data.get("date"));
    const ok=await run(tasks?{type:"createTask",groupId,input:{...common,title:name.trim(),assigneeId:ownerId,
      dueDate:date,effort:1,projectId:String(data.get("project")??"")||null}}:{type:"createProject",groupId,input:{...common,
      name:name.trim(),ownerId,memberIds:[ownerId],targetDate:date,color:"#926ddc"}},tasks?"Task added":"Project added");
    if(ok)close();
  }}>
    <input autoFocus value={name} onChange={e=>setName(e.target.value)} aria-label={"New "+item+" name"} placeholder={"Enter "+item+" name"} required maxLength={180}/>
    {role!=="Employee" && <select name="person" required value={valid?person:""} onChange={e=>setSelection(e.target.value)} aria-label={tasks?"Quick assignee":"Quick owner"}>
      {!valid && <option value="" disabled>Choose A Member</option>}
      <MemberOptions people={workspace.employees}/>
    </select>}
    {tasks && <select name="project" aria-label="Quick project" defaultValue={defaultProjectId(projects,defaults.project||settings.project)??""}>
      <option value="">{noProjectLabel}</option>
      {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>}
    <input name="date" type="date" aria-label="Deadline" defaultValue={defaults.date||localDay()} required/>
    <button className="bd-primary" disabled={!name.trim()||pending||!valid}>Add</button>
    {!name && <button type="button" className="bd-tool" onClick={e=>{
      const data=new FormData(e.currentTarget.form!);
      onDetails({...defaults,person:String(data.get("person")??person),date:String(data.get("date")),
        ...(tasks?{project:String(data.get("project")||noProjectFilter)}:{})});
      close();
    }} title="Full Form" aria-label="Full form"><Icon icon={faArrowUpRightFromSquare}/></button>}
    <button type="button" className="bd-tool" aria-label="Cancel quick add" onClick={close}><Icon icon={faXmark}/></button>
    {error && <span role="alert">{error}</span>}
  </form>;
}
