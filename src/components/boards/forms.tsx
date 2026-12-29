"use client";

import { pageRole } from "@/lib/page-access";

import { useState } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { priorities,statuses,type BoardColumn,type BoardRule,type Project,type ProjectInput,type TaskInput } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { AttachmentField, SavedAttachments, useAttachments } from "../attachment-field";
import { useCastle } from "../castle-context";
import { MemberOptions } from "../work/member-options";
import { localDay } from "../work/work-logic";
import { useWorkMutation } from "../work/mutations";
import { TaskForm } from "../work/task-form";
import { columnTitle } from "./column-center";
import { Modal } from "./ui";
import { labelColor, type BoardKind } from "./types";

type Close = {onClose:()=>void};
export function ItemForm({kind,defaults,project,onClose}:Close & {kind:BoardKind;defaults:Record<string,string>;project?:Project}) {
  const {workspace,employee}=useCastle();
  const role=pageRole(employee,kind==="tasks"?"work":"projects");
  const draft=useAttachments();
  const ownerId=workspace.employees.find(p=>p.id===defaults.person && isActiveMember(p))?.id ?? employee.id;
  const [members,setMembers]=useState(project?.memberIds??[ownerId]);
  const [owner,setOwner]=useState(project?.ownerId??ownerId);
  const groupId=defaults.manual || undefined;
  const shared={
    status:(defaults.status||"To Do") as TaskInput["status"],
    priority:(defaults.priority||"Medium") as TaskInput["priority"],
  };
  if(kind==="tasks")return <TaskForm projectId={defaults.project || undefined} groupId={groupId}
    assigneeId={role==="Employee"?employee.id:ownerId} onClose={onClose} defaults={{...shared,dueDate:defaults.date||localDay()}}/>;
  if (project && role==="Employee") return <Modal title={project.name} onClose={onClose}>
    <div className="bd-form">
      <p>{project.description || "No description added."}</p>
      <p>Project owner · {workspace.employees.find(p=>p.id===project.ownerId)?.name ?? "Deleted user"}</p>
      <p>Target date · {project.targetDate}</p>
      <SavedAttachments files={project.itemAttachments}/>
    </div>
  </Modal>;
  return <Modal title={project?"Edit Project":"New Project"} onClose={onClose} busy={draft.pending}>
    <form className="bd-form" onSubmit={async e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget);
      const input:ProjectInput={name:String(form.get("name")),description:String(form.get("description")),ownerId:owner,
        memberIds:[...new Set([...members,owner])],targetDate:String(form.get("targetDate")),color:String(form.get("color")),
        status:form.get("status") as TaskInput["status"],priority:form.get("priority") as TaskInput["priority"]};
      if(await draft.save(project?{type:"updateProject",projectId:project.id,input}:{type:"createProject",input,groupId},project?"Project saved":"Project created"))onClose();
    }}>
      <label>Project Name<input autoFocus name="name" required maxLength={180} defaultValue={project?.name}/></label>
      <label>Description<textarea rows={2} name="description" defaultValue={project?.description}/></label>
      <div className="bd-filter-grid">
        <label>Project Owner<select value={owner} onChange={e=>setOwner(e.target.value)}>
          <MemberOptions people={workspace.employees} currentId={project?.ownerId}/>
        </select></label>
        <label>Target Date<input name="targetDate" type="date" required defaultValue={project?.targetDate||defaults.date||localDay()}/></label>
        <label>Status<select name="status" defaultValue={project?.status||shared.status}>{statuses.map(s=><option key={s}>{s}</option>)}</select></label>
        <label>Priority<select name="priority" defaultValue={project?.priority||shared.priority}>{priorities.map(p=><option key={p}>{p}</option>)}</select></label>
      </div>
      <label>Color<input name="color" type="color" defaultValue={project?.color||"#8d68f5"}/></label>
      <fieldset><legend>Members</legend><div className="bd-filter-grid">{workspace.employees.filter(p=>isActiveMember(p)||members.includes(p.id)).map(p=><label key={p.id} className="bd-check">
        <input type="checkbox" checked={members.includes(p.id)||p.id===owner} disabled={p.id===owner}
          onChange={e=>setMembers(e.target.checked?[...members,p.id]:members.filter(id=>id!==p.id))}/>{p.name}{!isActiveMember(p) && " (inactive)"}
      </label>)}</div></fieldset>
      <AttachmentField draft={draft} saved={project?.itemAttachments}/>
      {draft.error && <p role="alert">{draft.error}</p>}
      <footer><button type="button" disabled={draft.pending} onClick={onClose}>Cancel</button><button disabled={draft.pending} className="bd-primary">{draft.pending?"Saving…":project?"Save Changes":"Create Project"}</button></footer>
    </form>
  </Modal>;
}

export function ColumnSettings({column,onSave,onClose}:Close & {column:BoardColumn;onSave:(c:BoardColumn)=>void}) {
  const [name,setName]=useState(column.name);
  const [options,setOptions]=useState(column.options?.join("\n")??"");
  const [colors,setColors]=useState(column.options?.map(value=>labelColor(column,value))??[]);
  const labels=[...new Set(options.split("\n").map(s=>s.trim()).filter(Boolean))];
  const colored=!!column.options && column.type!=="dropdown";
  const swatches=labels.map((value,i)=>colors[i]??labelColor({...column,options:labels},value));
  return <Modal title={"Edit "+columnTitle(column.type)+" column"} onClose={onClose}>
    <form className="bd-form" onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      onSave({...column,name:name.trim(),width:Number(data.get("width")),
        ...(column.options?{options:labels,...(colored?{colors:swatches}:{})}:{}),
        ...(column.type==="formula"?{formula:String(data.get("formula"))}:{})});
    }}>
      <label>Column Name<input autoFocus required maxLength={180} onFocus={e=>e.target.select()} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Width In Pixels<input name="width" type="number" min={column.id==="name"?195:70} max={1600} required defaultValue={column.width}/></label>
      {column.options && <label>Labels, one per line<textarea rows={6} value={options} onChange={e=>setOptions(e.target.value)}/><small>Existing values remain until you change the cells.</small></label>}
      {colored && <div className="bd-filter-grid">{labels.map((label,i)=><label className="bd-check" key={i}>
        <input type="color" value={swatches[i]} onChange={e=>setColors(swatches.map((c,j)=>j===i?e.target.value:c))}/>{label}
      </label>)}</div>}
      {column.type==="formula" && <label>Formula<textarea name="formula" required maxLength={4000} placeholder="{Hours} * 2" defaultValue={column.formula}/><small>Use column names in braces, arithmetic, SUM, AVERAGE, MIN, MAX or ROUND.</small></label>}
      <footer><button type="button" onClick={onClose}>Cancel</button><button className="bd-primary" disabled={!name.trim()||!!column.options&&!options.trim()}>Save Column</button></footer>
    </form>
  </Modal>;
}

export function Rules({kind,onClose}:Close & {kind:BoardKind}) {
  const {workspace,employee}=useCastle();
  const {run,pending,error}=useWorkMutation();
  const [rules,set]=useState(workspace.boards[kind].rules);
  return <Modal title="Board Automations" onClose={onClose}>
    <form className="bd-form" onSubmit={async e=>{
      e.preventDefault();
      if(await run({type:"setBoardRules",board:kind,rules},"Automations saved"))onClose();
    }}>
      <p>Apply actions to {kind} when their status changes. Reassignment requires permission to assign work.</p>
      {rules.map(rule=>{
        const update=(patch:Partial<BoardRule>)=>set(rules.map(r=>r.id===rule.id?{...r,...patch}:r));
        return <fieldset key={rule.id}>
          <div className="bd-between"><strong>When Status Changes To</strong><button type="button" aria-label="Remove automation" onClick={()=>set(rules.filter(r=>r.id!==rule.id))}><Icon icon={faTrash}/></button></div>
          <select aria-label="Trigger status" value={rule.when} onChange={e=>update({when:e.target.value as BoardRule["when"]})}>{statuses.map(s=><option key={s}>{s}</option>)}</select>
          <div className="bd-filter-grid">
            <label>Action<select value={rule.field} onChange={e=>{
              const field=e.target.value as BoardRule["field"];
              update({field,value:field==="priority"?"High":field==="person"?employee.id:"1"});
            }}><option value="priority">Set Priority</option><option value="date">Set Deadline</option><option value="person">Assign To</option></select></label>
            {rule.field==="date"?<label>Days From Now<input type="number" required min={0} max={365} value={rule.value} onChange={e=>update({value:e.target.value})}/></label>:
              <label>Value<select value={rule.value} onChange={e=>update({value:e.target.value})}>
                {rule.field==="person"?<MemberOptions people={workspace.employees} currentId={rule.value}/>:priorities.map(p=><option key={p}>{p}</option>)}
              </select></label>}
          </div>
        </fieldset>;
      })}
      <button type="button" onClick={()=>set([...rules,{id:crypto.randomUUID(),when:"Blocked",field:"priority",value:"High"}])}>+ Add automation</button>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" onClick={onClose}>Cancel</button><button className="bd-primary" disabled={pending}>Save Automations</button></footer>
    </form>
  </Modal>;
}
