"use client";

import { pageRole, hasPage } from "@/lib/page-access";

import { useState } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faAngleDown, faArrowRight, faBoxArchive, faCirclePlus, faClone, faEllipsis, faFileArrowDown, faLink, faMagnifyingGlass, faPlus, faRobot, faTableColumns, faTrash, faUserPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import type { BoardColumn, Status, Priority, TaskInput, ProjectInput, Project } from "@/lib/domain";
import { projectTaskIds } from "@/lib/delete-rows";
import { isActiveMember } from "@/lib/teams";
import { useCastle } from "../castle-context";
import { csvFromRows } from "../operations/metrics";
import { useWorkMutation } from "../work/mutations";
import { TaskForm } from "../work/task-form";
import { canDiscuss, noProjectLabel, taskStatuses, taskPriorities } from "../work/work-logic";
import { AlternateViews } from "./alternate-views";
import { ColumnCenter,columnTitle,columnOptions } from "./column-center";
import { displayCustom } from "./column-values";
import { Filters } from "./filters";
import { ColumnSettings,ItemForm,Rules } from "./forms";
import { selectRows } from "./query";
import { RowConfirmation, type RowAction } from "./row-confirmation";
import { BoardTable } from "./table";
import { noProjectFilter, projectChoices } from "./task-project";
import { accents,boardRows,emptySettings,modes,type BoardKind,type BoardRow,type SavedView,type ViewMode,type ViewSettings } from "./types";
import { Menu,Modal,NamePrompt } from "./ui";
import "./board.css";

type Panel="new"|"columns"|"rules"|"archive"|"view"|"group"|"moveGroup"|"renameView"|"subtask"|"formula"|"edit";
type Preferences={views:SavedView[];main:ViewSettings};
function readPreferences(key:string):Preferences {
  try {
    const prefs=JSON.parse(localStorage.getItem(key)??"null");
    if(prefs?.main && Array.isArray(prefs.views))return prefs;
  }catch { /* Private browsing may restrict local storage. */ }
  return {views:[],main:emptySettings};
}

export function Board({kind}:{kind:BoardKind}) {
  const {workspace,employee,mode,openProject,openTask,navigate,notify}=useCastle();
  const role=pageRole(employee, kind==="tasks" ? "work" : "projects");
  const {run,pending,error}=useWorkMutation(true);
  const board=workspace.boards[kind];
  const {columns}=board;
  const tasks=kind==="tasks", item=tasks?"task":"project", title=tasks?(role==="Employee"?"My Work":"Tasks"):"Projects";
  const allRows=boardRows(workspace,employee,false,kind);
  const all=allRows[kind],related=tasks?allRows.projects:allRows.tasks;
  const canCreate=tasks || role!=="Employee";
  function open(id:string) {
    if (tasks) return openTask(id);
    const target = all.find(r=>r.id===id)?.project;
    if (!target) return;
    if (canDiscuss(target, employee)) return openProject(id);
    setProject(target);
    setPanel("edit");
  }
  const [panel,setPanel]=useState<Panel>();
  const [defaults,setDefaults]=useState<Record<string,string>>({});
  const [project,setProject]=useState<Project>();
  const [after,setAfter]=useState<string>();
  const [formula,setFormula]=useState<BoardColumn>();
  const [selection,select]=useState<string[]>([]);
  const [confirmation,setConfirmation]=useState<RowAction>();
  const key="castle.views.v1."+mode+"."+employee.id+"."+kind;
  const [prefs,setPrefs]=useState(()=>readPreferences(key));
  const [viewIndex,switchTo]=useState(-1);
  const [alternate,setAlternate]=useState<ViewMode>("Main table");
  const [storedSettings,set]=useState<ViewSettings>(prefs.main);
  // A saved view may reference a previous type of a column. Keep its slot
  // pinned, hidden, sorted or filtered even when someone else changes the type.
  const activeIds = new Map<string,string>();
  const originalFields = new Map<string,BoardColumn>();
  for (const [activeId, variants] of Object.entries(board.variants ?? {})) {
    for (const column of variants) {
      activeIds.set(column.id,activeId);
      if (column.builtin) originalFields.set(column.id,column);
    }
  }
  const activeId=(id:string)=>activeIds.get(id) ?? id;
  const mappedSettings = activeIds.size ? {
    ...storedSettings,
    hidden:storedSettings.hidden.map(activeId),
    pinned:storedSettings.pinned.map(activeId),
    groupBy:activeId(storedSettings.groupBy),
    rules:storedSettings.rules.map(rule=>({...rule,key:activeId(rule.key)})),
    sort:storedSettings.sort.map(rule=>({...rule,key:activeId(rule.key)})),
  } : storedSettings;
  const activePeople = workspace.employees.filter(isActiveMember);
  const settings = {
    ...mappedSettings,
    person: activePeople.some(p=>p.id===mappedSettings.person) ? mappedSettings.person : "",
    project: tasks && mappedSettings.project!==noProjectFilter && !related.some(p=>p.id===mappedSettings.project)
      ? "" : mappedSettings.project,
  };
  const current=prefs.views[viewIndex];
  const view=current?.mode??alternate;
  const close=()=>setPanel(undefined);
  const activeFilter=settings.person||settings.search||settings.project||settings.priority||settings.status||settings.deadline||settings.rules.length||settings.sort.length;
  const fields=columns.map(c=>c.id);
  const groupBy=["none","manual",...fields].includes(settings.groupBy)?settings.groupBy:"status";
  const visible=columns.filter(c=>c.id==="name"||!settings.hidden.includes(c.id))
    .sort((a,b)=>Number(b.id==="name"||settings.pinned.includes(b.id))-Number(a.id==="name"||settings.pinned.includes(a.id)));
  function save(next:Preferences){
    setPrefs(next);
    try{localStorage.setItem(key,JSON.stringify(next));}catch{notify("View changes will only last until you leave the board.");}
  }
  function change(patch:Partial<ViewSettings>){
    const updated={...settings,...patch};
    set(updated);
    if(current)save({...prefs,views:prefs.views.map((v,i)=>i===viewIndex?{...v,settings:updated}:v)});
    else {
      // Search and quick filters stay temporary. Keep the table layout between visits.
      const {hidden,pinned,groupBy}=updated;
      save({...prefs,main:{...emptySettings,hidden,pinned,groupBy}});
    }
  }
  function tab(next:ViewMode,index=-1){
    switchTo(index);
    setAlternate(next);
    if(index!==-1)set(prefs.views[index].settings);
    else if(current)set(prefs.main);
    select([]);
  }
  function display(row:BoardRow,id:string):string {
    const col=columns.find(c=>c.id===id);
    const value=row.values[id]??"";
    if(!col)return value;
    if(!col.builtin)return displayCustom({row,value,column:col,rows:all,related,columns,viewerId:employee.id,people:workspace.employees});
    if(id==="person")return workspace.employees.find(p=>p.id===value)?.name??"";
    if(id==="members")return workspace.employees.filter(p=>row.project?.memberIds.includes(p.id)).map(p=>p.name).join(", ");
    if(id==="project")return value ? related.find(r=>r.id===value)?.name??"" : noProjectLabel;
    return value;
  }
  const filtered=selectRows(all,settings,fields,display);
  const selectionIds=new Set(selection);
  const selected=filtered.filter(r=>selectionIds.has(r.id)).map(r=>r.id);
  const create=(values:Record<string,string>={})=>{
    const next={priority:settings.priority,person:settings.person,project:settings.project,status:settings.status,...values};
    if(role==="Employee" && ["Done","In Review"].includes(next.status))next.status="To Do";
    setDefaults(next);
    setPanel("new");
  };
  const edit=async(id:string,field:string,value:string)=>{
    // The calendar, Kanban and bulk actions edit the original workspace fields.
    const col=columns.find(c=>c.id===field) ?? originalFields.get(field);
    if(!col)return;
    if(!col.builtin){
      await run({type:"setBoardCell",board:kind,rowId:id,columnId:field,value});
      return;
    }
    const shared={status:{status:value as Status},priority:{priority:value as Priority}};
    if(tasks){
      if(field==="project"){
        const {locked,canDetach}=projectChoices(all.find(row=>row.id===id)?.task,role,employee.id);
        if(locked || (!value && !canDetach)){
          notify("A manager or administrator needs to make this project change.");
          return;
        }
      }
      const map:Record<string,Partial<TaskInput>>={...shared,name:{title:value},person:{assigneeId:value},date:{dueDate:value},project:{projectId:value||null},effort:{effort:Number(value)}};
      if(map[field])await run({type:"updateTask",taskId:id,input:map[field]});
    }else{
      const map:Record<string,Partial<ProjectInput>>={...shared,name:{name:value},person:{ownerId:value},date:{targetDate:value}};
      if(map[field])await run({type:"updateProject",projectId:id,input:map[field]});
    }
  };
  const saveColumns=async(next:BoardColumn[])=>run({type:"setBoardColumns",board:kind,columns:next});
  const addColumn=(afterId?:string)=>{setAfter(afterId);setPanel("columns");};
  async function insert(types:string[],template?:BoardColumn){
    const additions=types.map(type=>{
      const base=template?.name??columnTitle(type);
      let name=base,n=2;
      while(columns.some(c=>c.name.toLowerCase()===name.toLowerCase()))name=base.slice(0,170)+" "+n++;
      if(template)return {...template,name};
      return {id:crypto.randomUUID(),type,name,width:["timeline","long-text","dependencies","connect","mirror"].includes(type)?210:155,options:columnOptions(type)};
    });
    const next=columns.slice();
    next.splice(after?columns.findIndex(c=>c.id===after)+1:columns.length,0,...additions);
    close();
    if(await saveColumns(next)){
      if(view!=="Main table")tab("Main table");
      const first=additions[0];
      if(first.type==="formula"&&!template){setFormula(first);setPanel("formula");}
      requestAnimationFrame(()=>{
        const head=document.querySelector<HTMLElement>('th[data-column="'+first.id+'"]');
        head?.scrollIntoView({inline:"center",block:"nearest",behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
      });
      notify(additions.map(c=>c.name).join(" + ")+" added to "+title);
    }
  }
  async function bulk(action:"duplicate"|"archive"|"delete",ids:string[]){
    if(action==="archive"){
      setConfirmation({action,kind,ids});
      return;
    }
    if(action==="delete"){
      if(role==="Employee")return;
      // Freeze every linked task at confirmation time, including archived tasks.
      setConfirmation(kind==="tasks" ? {action,kind,ids}
        : {action,kind,ids,taskIds:projectTaskIds(workspace.tasks,new Set(ids))});
      return;
    }
    if(await run({type:"duplicateRows",board:kind,ids},"Duplicated"))select([]);
  }
  async function moveSelection(groupId:string){
    if(await run({type:"moveBoardRows",board:kind,ids:selected,groupId})){
      change({groupBy:"manual",sort:[]});
      select([]);
    }
  }
  function download(){
    const rows=selected.length?filtered.filter(r=>selected.includes(r.id)):filtered;
    const csv=csvFromRows([visible.map(c=>c.name),...rows.map(row=>visible.map(c=>{
      const value=display(row,c.id);
      // Disambiguate an actual project named like the standalone CSV marker.
      return c.id==="project" && row.task?.projectId && value.toLowerCase()===noProjectLabel.toLowerCase() ? row.task.projectId : value;
    }))]);
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}));
    link.download=kind+".csv";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  function saveView(name:string) {
    if([...modes,...prefs.views.map(v=>v.name)].includes(name)){notify("Choose a unique view name.");return;}
    const next={name,mode:view,settings};
    const views=panel==="renameView"?prefs.views.map((v,i)=>i===viewIndex?next:v):[...prefs.views,next];
    save({...prefs,views});
    if(panel!=="renameView")switchTo(views.length-1);
    close();
  }
  const savedViewButton=<button onClick={()=>setPanel("view")}>Save As New View</button>;
  const addGroup=()=>setPanel("group");
  const archived=panel==="archive"?boardRows(workspace,employee,true,kind)[kind]:[];
  return <section className="bd-root bd-theme">
    <header className="bd-heading">
      <h1>{title}</h1>
      <Menu compact label="Board Menu" icon={faAngleDown}>{dismiss=><>
        <button onClick={()=>{dismiss();change(emptySettings);}}>Reset Current View</button>
        <button onClick={()=>{dismiss();download();}}><Icon icon={faFileArrowDown}/>Export CSV</button>
        {role!=="Employee" && <>
          <button onClick={()=>{dismiss();setPanel("archive");}}><Icon icon={faBoxArchive}/>Archived {tasks ? "Tasks" : "Projects"}</button>
        </>}
      </>}</Menu>
      <div className="bd-right">
        {role!=="Employee" && <button className="bd-tool" onClick={()=>setPanel("rules")}><Icon icon={faRobot}/>Automate{board.rules.length?" / "+board.rules.length:""}</button>}
        {employee.role==="Administrator" && <button className="bd-tool bd-invite" onClick={()=>navigate("access")}><Icon icon={faUserPlus}/>Invite</button>}
        <button className="bd-tool" title="Copy Board Link" aria-label="Copy board link" onClick={async()=>{
          try{await navigator.clipboard.writeText(location.href);notify("Board link copied");}catch{notify("Copy the board address from your browser.");}
        }}><Icon icon={faLink}/></button>
      </div>
    </header>
    <div className="bd-tabs">
      {modes.map(name=><button key={name} aria-pressed={!current&&name===view} onClick={()=>tab(name)}>{name==="Main table"?"Main Table":name}</button>)}
      {prefs.views.map((v,i)=><button key={v.name} aria-pressed={i===viewIndex} onClick={()=>tab(v.mode,i)}>{v.name}</button>)}
      <Menu compact label="View Options" icon={faEllipsis}>{dismiss=><div className="bd-view-menu" onClick={dismiss}>
        {savedViewButton}
        {current && <>
          <button onClick={()=>setPanel("renameView")}>Rename View</button>
          <button onClick={()=>{if(window.confirm("Remove this saved view?")){save({...prefs,views:prefs.views.filter((_,i)=>i!==viewIndex)});tab("Main table");}}}>Delete View</button>
        </>}
      </div>}</Menu>
      <button title="Add View" aria-label="Add view" onClick={()=>setPanel("view")}><Icon icon={faPlus}/></button>
    </div>
    <div className="bd-bar">
      {canCreate && <div className="bd-new">
        <button className="bd-primary" onClick={()=>create()}>New {tasks?"Task":"Project"}</button>
        <Menu compact icon={faAngleDown} label="New Options">{dismiss=><>
          <button onClick={()=>{dismiss();create();}}>New {tasks?"Task":"Project"}</button>
          <button onClick={()=>{dismiss();addGroup();}}>New Group</button>
        </>}</Menu>
      </div>}
      <label className="bd-search"><Icon icon={faMagnifyingGlass}/><input placeholder="Search" aria-label={"Search "+kind} value={settings.search} onChange={e=>change({search:e.target.value})}/></label>
      <Filters kind={kind} columns={columns} settings={settings} change={change}/>
      {view==="Main table" && <button className="bd-tool bd-center" onClick={()=>addColumn()}><Icon icon={faCirclePlus}/>Column Center</button>}
      {!!activeFilter && <button className="bd-tool" aria-label="Clear search, filters and sorting" title="Clear search, filters and sorting" onClick={()=>change({...emptySettings,hidden:settings.hidden,pinned:settings.pinned,groupBy})}><Icon icon={faXmark}/></button>}
    </div>
    {!!selected.length && <div className="bd-bulk" role="group" aria-label="Selection actions">
      <strong aria-live="polite" aria-atomic="true"><span>{selected.length}</span> {selected.length===1?item:kind} selected</strong>
      <div className="bd-bulk-actions">
        <button disabled={pending} onClick={()=>void bulk("duplicate",selected)}><Icon icon={faClone}/>Duplicate</button>
        <button aria-label="Export CSV" title="Export CSV" onClick={download}><Icon icon={faFileArrowDown}/>Export</button>
        {role!=="Employee" && <button disabled={pending} onClick={()=>void bulk("archive",selected)}><Icon icon={faBoxArchive}/>Archive</button>}
        <Menu icon={faTableColumns} label="Change" disabled={pending}>{dismiss=><div className="bd-bulk-fields">
          {["person","status","priority"].map(field=>{
            if(field==="person"&&role==="Employee")return null;
            const choices=field==="person"?activePeople:(field==="status"?taskStatuses:taskPriorities).map(v=>({id:v,name:v}));
            return <label key={field}>{(columns.find(c=>c.id===field) ?? originalFields.get(field))?.name}
              <select value="choose" onChange={async e=>{
                const value=e.target.value;
                dismiss();
                for(const id of selected)await edit(id,field,value);
                select([]);
              }}>
                <option value="choose" disabled>Choose…</option>
                {choices.map(o=><option key={o.id} value={o.id} disabled={role==="Employee"&&["Done","In Review"].includes(o.id)}>{o.name}</option>)}
              </select>
            </label>;
          })}
        </div>}</Menu>
        <Menu icon={faArrowRight} label="Move To" disabled={pending}>{dismiss=><div className="bd-bulk-fields">
          {!!board.groups.length && <label>Move To Group
            <select value="choose" onChange={e=>{
              const value=e.target.value;
              dismiss();
              void moveSelection(value);
            }}>
              <option value="choose" disabled>Choose…</option>
              <option value="">Ungrouped</option>
              {board.groups.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </label>}
          <button onClick={()=>{dismiss();setPanel("moveGroup");}}><Icon icon={faPlus}/>Move To New Group</button>
        </div>}</Menu>
        {role!=="Employee" && <button className="bd-delete" disabled={pending} aria-haspopup="dialog"
          onClick={()=>void bulk("delete",selected)}><Icon icon={faTrash}/>Delete</button>}
      </div>
      <button onClick={()=>select([])} aria-label="Clear selection" title="Clear Selection"><Icon icon={faXmark}/></button>
    </div>}
    {view==="Main table"?<BoardTable kind={kind} rows={filtered} all={all} related={related} visible={visible} settings={{...settings,groupBy}}
      change={change} selected={selected} select={select} display={display} edit={edit} open={open} create={create} canCreate={canCreate}
      editProject={row=>{setProject(row.project);setPanel("edit");}} subtask={id=>{setDefaults({project:id});setPanel("subtask");}}
      saveColumns={saveColumns} addColumn={addColumn} bulk={bulk} addGroup={addGroup}/>:
      <AlternateViews kind={kind} view={view} rows={filtered} columns={columns} onOpen={open} onEdit={edit} canCreate={canCreate} onCreate={create}/>}
    {panel==="columns" && <ColumnCenter columns={columns} onTemplate={c=>void insert([c.type],c)} onAdd={insert} onClose={close}/>}
    {panel==="formula" && formula && <ColumnSettings column={formula} onClose={close} onSave={async c=>{if(await saveColumns(columns.map(old=>old.id===c.id?c:old)))close();}}/>}
    {(panel==="new"||panel==="edit") && <ItemForm kind={kind} defaults={panel==="edit"?{}:defaults} project={panel==="edit"?project:undefined} onClose={close}/>}
    {panel==="subtask" && hasPage(employee,"work") && <TaskForm projectId={defaults.project} onClose={close}/>}
    {panel==="rules" && <Rules kind={kind} onClose={close}/>}
    {(panel==="view"||panel==="renameView") && <NamePrompt title={panel==="view"?"Save As New View":"Rename View"} label="View Name" initial={panel==="renameView"?current?.name:""} onClose={close} onSave={saveView}/>}
    {(panel==="group"||panel==="moveGroup") && <NamePrompt title={panel==="moveGroup"?"Move To New Group":"New Group"} label="Group Name" submit={panel==="moveGroup"?"Create And Move":"Add Group"} onClose={close} onSave={async name=>{
      const group={id:crypto.randomUUID(),name,color:accents[board.groups.length%accents.length]};
      if(await run({type:"setBoardGroups",board:kind,groups:[...board.groups,group]})){
        if(panel==="moveGroup")await moveSelection(group.id);
        else change({groupBy:"manual"});
        close();
      }
    }}/>}
    {confirmation && <RowConfirmation target={confirmation} rows={all}
      onClose={()=>setConfirmation(undefined)} onSaved={()=>{setConfirmation(undefined);select([]);}}/>}
    {panel==="archive" && <Modal title={tasks ? "Archived Tasks" : "Archived Projects"} onClose={close}>
      {!archived.length && <p>No archived {kind}.</p>}
      {archived.map(row=><div className="bd-between" key={row.id}>{row.name}<button className="bd-tool" disabled={pending} onClick={()=>void run({type:"archiveRows",board:kind,ids:[row.id],archived:false},"Restored")}>Restore</button></div>)}
      {error && <p role="alert">{error}</p>}
    </Modal>}
  </section>;
}
