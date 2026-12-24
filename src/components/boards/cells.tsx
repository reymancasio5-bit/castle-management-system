"use client";

import { pageRole } from "@/lib/page-access";

import { useState, type CSSProperties } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faArrowUpRightFromSquare, faCheck, faPen, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "../castle-context";
import { Avatar } from "../work/elements";
import { MemberOptions } from "../work/member-options";
import { isActiveMember } from "@/lib/teams";
import { noProjectLabel,taskPriorities,taskStatuses } from "../work/work-logic";
import { useWorkMutation } from "../work/mutations";
import { CustomCell } from "./custom-cell";
import { projectChoices } from "./task-project";
import { labelColor,labelStyle,statusColor, type BoardRow, type BoardColumn, type Edit } from "./types";

type CellProps={row:BoardRow;column:BoardColumn;rows:BoardRow[];related:BoardRow[];columns:BoardColumn[];edit:Edit;editProject:()=>void};

export function Cell({row,column,edit,rows,related,columns,editProject}:CellProps){
  const {workspace,employee}=useCastle();
  const role=pageRole(employee, row.task ? "work" : "projects");
  const {id}=column, value=row.values[id]??"";
  const change=(next:string)=>{ if(next!==value)void edit(row.id,id,next); };
  const label=column.name+" for "+row.name;
  if(!column.builtin)return <CustomCell row={row} column={column} rows={rows} related={related} columns={columns} value={value} readOnly={!row.editable} onChange={change}/>;
  switch(id){
    case "status":
    case "priority":{
      const limited=role==="Employee" && id==="status";
      const choices=id==="status"?taskStatuses:taskPriorities;
      return <select className="bd-chip" aria-label={label} value={value} onChange={e=>change(e.target.value)}
        disabled={!row.editable || (limited && value==="In Review")} style={labelStyle(statusColor[value])}>
        {choices.map(option=><option key={option} disabled={limited && (option==="In Review"||option==="Done")}>{option}</option>)}
      </select>;
    }
    case "person":{
      const person=workspace.employees.find(p=>p.id===value);
      return <div className="bd-cover"><Avatar person={person}/><span>{person?.name ?? "Deleted user"}</span>
        <select aria-label={label} disabled={!row.editable||role==="Employee"} value={value} onChange={e=>change(e.target.value)}>
          <MemberOptions people={workspace.employees} currentId={value}/>
        </select>
      </div>;
    }
    case "project":{
      const {locked,canDetach}=projectChoices(row.task,role,employee.id);
      return <select className="bd-choice" aria-label={label} value={value} disabled={!row.editable || locked} onChange={e=>change(e.target.value)}>
        <option value="" disabled={!canDetach}>{noProjectLabel}</option>
        {related.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select>;
    }
    case "members":{
      const people=workspace.employees.filter(p=>isActiveMember(p) && row.project?.memberIds.includes(p.id));
      return <button className="bd-stack" title={people.map(p=>p.name).join(", ")} aria-label={label} onClick={editProject} disabled={!row.editable}>
        {people.slice(0,4).map(p=><Avatar key={p.id} person={p}/>)}{people.length>4 && <span>+{people.length-4}</span>}
      </button>;
    }
    case "date":
      return <input className="bd-input" type="date" aria-label={label} disabled={!row.editable} value={value} onChange={e=>{if(e.target.value)change(e.target.value);}}/>;
    case "effort":
      return row.project?value:<input key={value} className="bd-input" type="number" step="any" min={0.01} max={1000} required aria-label={label} disabled={!row.editable} defaultValue={value}
        onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();if(e.key==="Escape"){e.currentTarget.value=value;e.currentTarget.blur();}}}
        onBlur={e=>{if(e.target.checkValidity())change(e.target.value);e.target.value=value;}}/>;
    case "progress":
      return <span className="bd-progress"><progress value={value} max="100" aria-label={label}/>{value}%</span>;
    default:return value;
  }
}

export function Subitems({row,related,onAddTask}:{row:BoardRow;related:BoardRow[];onAddTask:()=>void}){
  const {openTask,mutate}=useCastle();
  const [draft,set]=useState("");
  const {run,error,pending}=useWorkMutation();
  if(row.project)return <div className="bd-subs">
    {related.filter(task=>task.values.project===row.id).map(t=><button key={t.id} onClick={()=>openTask(t.id)}>
      <Icon icon={faArrowUpRightFromSquare}/>{t.name}<span style={{"--stage":statusColor[t.values.status]} as CSSProperties}>{t.values.status}</span>
    </button>)}
    <button onClick={onAddTask}>+ Add task</button>
  </div>;
  const taskId=row.id;
  return <div className="bd-subs">
    {row.task?.subtasks.map(sub=><div key={sub.id}>
      <input type="checkbox" disabled={pending} checked={sub.done} aria-label={"Complete "+sub.title}
        onChange={()=>void run({type:"toggleSubtask",taskId,subtaskId:sub.id})}/>
      <input key={sub.title} aria-label="Subitem name" maxLength={180} defaultValue={sub.title} onKeyDown={e=>{
        if(e.key==="Escape")e.currentTarget.value=sub.title;
        if(["Escape","Enter"].includes(e.key))e.currentTarget.blur();
      }} onBlur={e=>{
        const title=e.target.value.trim();
        if(title && title!==sub.title)void run({type:"editSubtask",taskId,subtaskId:sub.id,title});
        e.target.value=sub.title;
      }}/>
      <button aria-label={"Remove "+sub.title} onClick={()=>{if(window.confirm("Remove this subitem?"))void mutate({type:"editSubtask",taskId,subtaskId:sub.id}).catch(()=>{});}}><Icon icon={faXmark}/></button>
    </div>)}
    <form onSubmit={async e=>{e.preventDefault();if(draft.trim() && await run({type:"editSubtask",taskId,title:draft.trim()}))set("");}}>
      <Icon icon={faPen}/><input aria-label="Add subitem" value={draft} placeholder="Add subitem" maxLength={180} onChange={e=>set(e.target.value)}/>
      <button aria-label="Save subitem" disabled={!draft.trim()||pending}><Icon icon={faCheck}/></button>
    </form>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function Summary({column,rows}:{column:BoardColumn;rows:BoardRow[]}) {
  const values=rows.map(row=>row.values[column.id]??"");
  if(!values.length)return null;
  if(["status","label","priority"].includes(column.type)){
    const counts=new Map<string,number>();
    for(const value of values)counts.set(value,(counts.get(value)??0)+1);
    return <div className="bd-summary">{[...counts].map(([value,n])=><span key={value}
      style={{flex:n,backgroundColor:labelColor(column,value)}} title={(value||"Empty")+": "+n}/>)}</div>;
  }
  if(column.type==="numbers")return <>{Number(values.reduce((a,v)=>a+Number(v||0),0).toFixed(3))} sum</>;
  if(column.type==="checkbox")return <>{values.filter(value=>value==="true").length}/{rows.length} checked</>;
  if(column.type==="date"){
    const sorted=values.filter(Boolean).sort();
    const dates=[...new Set([sorted[0],sorted.at(-1)].filter(Boolean))];
    return <>{dates.map(d=>new Date(d+"T12:00:00").toLocaleDateString("en-US",{month:"short",day:"numeric"})).join(" – ")}</>;
  }
  if(column.type==="progress" && column.builtin)return <>{Math.round(values.reduce((a,v)=>a+Number(v),0)/rows.length)}% avg</>;
  return null;
}
