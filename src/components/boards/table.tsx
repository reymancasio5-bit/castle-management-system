"use client";

import { hasPage, pageRole } from "@/lib/page-access";

import { Fragment, useState, type CSSProperties, type DragEvent, type PointerEvent } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import {
  faAngleDown, faAngleRight, faArrowDown, faArrowDownAZ, faArrowDownZA, faArrowLeft, faArrowRight,
  faArrowUp, faCirclePlus, faCommentDots, faCopy, faEllipsis, faEyeSlash, faGripVertical, faPen,
  faPlus, faTableColumns, faThumbtack, faThumbtackSlash, faTrash,
} from "@fortawesome/free-solid-svg-icons";
import { columnTypes } from "@/lib/column-kinds";
import { isActiveMember } from "@/lib/teams";
import { useCastle } from "../castle-context";
import { useWorkMutation } from "../work/mutations";
import { noProjectLabel, projectAccess } from "../work/work-logic";
import { Menu,NamePrompt } from "./ui";
import { QuickAdd } from "./quick-add";
import { defaultProjectId, noProjectFilter } from "./task-project";
import { Cell,Subitems,Summary } from "./cells";
import { accents,labelColor,type BoardKind,type BoardRow,type BoardColumn,type DisplayValue,type Edit,type ViewSettings } from "./types";
import { ColumnSettings } from "./forms";
import { columnPreset, columnTitle } from "./column-center";
import { ColumnTypePicker } from "./column-type-picker";
import type {BoardGroup} from "@/lib/domain";

function ChangeType({kind,column,close,onFormula}: {
  kind:BoardKind; column:BoardColumn; close:()=>void; onFormula:()=>void;
}) {
  const {workspace} = useCastle();
  const {run,pending,error} = useWorkMutation();
  const saved = workspace.boards[kind].variants?.[column.id] ?? [];
  return <ColumnTypePicker column={column} onClose={close} pending={pending} error={error}
    linkedField={!!column.builtin || saved.some(c=>c.builtin)}
    previousTypes={saved.map(c=>c.type)}
    onChange={async type=>{
      const to = columnTypes.find(value=>value===type);
      if (!to) return false;
      const changed = await run({type:"changeColumnType",board:kind,columnId:column.id,to},
        column.name+" changed to "+columnTitle(to));
      if (changed && to==="formula" && !saved.some(c=>c.type===to)) onFormula();
      return changed;
    }}/>;
}

interface TableProps {
  kind:BoardKind;
  rows:BoardRow[];
  all:BoardRow[];
  related:BoardRow[];
  visible:BoardColumn[];
  settings:ViewSettings;
  change:(patch:Partial<ViewSettings>)=>void;
  selected:string[];
  select:(ids:string[])=>void;
  display:DisplayValue;
  open:(id:string)=>void;
  edit:Edit;
  editProject:(row:BoardRow)=>void;
  canCreate:boolean;
  create:(values:Record<string,string>)=>void;
  subtask:(projectId:string)=>void;
  addColumn:(after?:string)=>void;
  saveColumns:(columns:BoardColumn[])=>void;
  bulk:(action:"duplicate"|"archive"|"delete",ids:string[])=>void;
  addGroup:()=>void;
}

export function BoardTable({kind,rows,all,related,visible,settings,change,selected,select,display,open,edit,editProject,canCreate,create,subtask,addColumn,saveColumns,bulk,addGroup}:TableProps) {
  const {workspace,employee,notify}=useCastle();
  const role=pageRole(employee,kind==="tasks"?"work":"projects");
  const canExpand = hasPage(employee,"work");
  const {run}=useWorkMutation();
  const board=workspace.boards[kind],columns=board.columns;
  const selectedIds=new Set(selected);
  const projectCounts = new Map<string, number>();
  if (kind === "projects") for (const thread of workspace.threads) {
    projectCounts.set(thread.projectId, (projectCounts.get(thread.projectId) ?? 0) + 1);
  }
  const [changing,setChanging]=useState<BoardColumn>();
  const [edited,setEditing]=useState<BoardColumn>();
  const [formulaSource,setFormulaSource]=useState<string>();
  const editing=edited ?? (formulaSource && columns.find(c=>c.type==="formula" &&
    board.variants?.[c.id]?.some(old=>old.id===formulaSource)));
  const closeSettings=()=>{setEditing(undefined);setFormulaSource(undefined);};
  const [rename,setRename]=useState<BoardRow>();
  const [renameGroup,setRenameGroup]=useState<BoardGroup>();
  const [collapsed,collapse]=useState<string[]>([]);
  const [expanded,expand]=useState<string[]>([]);
  const [resize,setResize]=useState<{id:string;width:number}>();
  const groupBy=settings.groupBy;
  const manual=groupBy==="manual";
  const item=kind==="tasks"?"task":"project";
  const editableGroup=["status","priority","date","person","project"].includes(groupBy);
  const canAssignGroup=(key:string)=>groupBy!=="person" || !key || workspace.employees.some(p=>p.id===key && isActiveMember(p));
  const groupRows=new Map<string,BoardRow[]>();
  const groupKey=(row:BoardRow)=>manual?board.membership[row.id]||"":groupBy==="none"?"":editableGroup?row.values[groupBy]:display(row,groupBy);
  if(manual)board.groups.forEach(g=>groupRows.set(g.id,[]));
  for(const row of rows) {
    const key=groupKey(row);
    if(!groupRows.has(key))groupRows.set(key,[]);
    groupRows.get(key)!.push(row);
  }
  const emptyBoard=!all.length || (!rows.length && kind==="tasks" && !!settings.project);
  if(groupBy==="status" && emptyBoard){
    const restricted=role==="Employee" && ["Done","In Review"].includes(settings.status);
    groupRows.set(restricted ? "To Do" : settings.status || "To Do",[]);
  }
  if(groupBy==="project" && emptyBoard)groupRows.set(defaultProjectId(related,settings.project) ?? "",[]);
  if(groupBy==="status" && role!=="Employee" && rows.length && !groupRows.has("Done"))groupRows.set("Done",[]);
  if(!groupRows.size && emptyBoard)groupRows.set("",[]);
  const toggle=(arr:string[],key:string)=>arr.includes(key)?arr.filter(x=>x!==key):[...arr,key];
  const saveGroups=(groups:BoardGroup[])=>run({type:"setBoardGroups",board:kind,groups});
  const reorder=(id:string,to:number)=>{
    const current=columns.findIndex(c=>c.id===id);
    if(current<1 || to<1 || current===to)return;
    const next=columns.slice();
    next.splice(to,0,...next.splice(current,1));
    saveColumns(next);
  };
  function startResize(e:PointerEvent,c:BoardColumn){
    e.preventDefault();
    const x=e.clientX;
    const width=(p:globalThis.PointerEvent)=>Math.round(Math.min(1600,Math.max(c.id==="name"?195:70,c.width+p.clientX-x)));
    function move(p:globalThis.PointerEvent){setResize({id:c.id,width:width(p)});}
    function finish(p:globalThis.PointerEvent){
      window.removeEventListener("pointermove",move);
      window.removeEventListener("pointerup",finish);
      window.removeEventListener("pointercancel",finish);
      setResize(undefined);
      if(p.type==="pointerup")saveColumns(columns.map(col=>col.id===c.id?{...col,width:width(p)}:col));
    }
    window.addEventListener("pointermove",move);
    window.addEventListener("pointerup",finish);
    window.addEventListener("pointercancel",finish);
  }
  const width=(c:BoardColumn)=>resize?.id===c.id?resize.width:c.width;
  const totalWidth=visible.reduce((sum,c)=>sum+width(c),86);
  function sticky(c:BoardColumn,i:number):CSSProperties {
    return i===0||settings.pinned.includes(c.id)?{position:"sticky",left:38+visible.slice(0,i).reduce((sum,col)=>sum+width(col),0),zIndex:3}:{};
  }
  function onDrop(e:DragEvent,key:string,beforeId?:string){
    e.preventDefault();
    const id=e.dataTransfer.getData("castle-row");
    const row=rows.find(r=>r.id===id);
    if(!row || beforeId===id)return;
    if(!manual && groupKey(row)!==key){
      if(!canAssignGroup(key))return notify("Choose an active member to reassign work.");
      if(editableGroup)void edit(id,groupBy,key);
      else notify("Use Board groups to move items between these groups.");
      return;
    }
    if(settings.sort.length)change({sort:[]});
    void run({type:"moveBoardRows",board:kind,ids:[id],groupId:manual?key:undefined,beforeId});
  }
  function header(c:BoardColumn,i:number){
    const index=columns.indexOf(c);
    const sort=settings.sort.find(rule=>rule.key===c.id);
    const frozen=settings.pinned.includes(c.id);
    const preset=columnPreset(c.type);
    const linked=c.builtin || board.variants?.[c.id]?.some(col=>col.builtin);
    return <th key={c.id} style={sticky(c,i)} scope="col" data-column={c.id}
      draggable={i!==0} onDragStart={e=>e.dataTransfer.setData("castle-column",c.id)}
      onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();reorder(e.dataTransfer.getData("castle-column"),index);}}>
      <div className="bd-headcell">
        <button title={"Edit "+c.name} onClick={()=>setEditing(c)}>{c.name}{sort && <Icon icon={sort.desc?faArrowDown:faArrowUp}/>}</button>
        <Menu compact label={c.name+" column menu"} icon={faEllipsis}>{close=><div className="bd-column-menu">
          <button onClick={()=>{close();setEditing(c);}}><Icon icon={faPen}/>Edit Column</button>
          {c.id!=="name" && <button onClick={()=>{close();setChanging(c);}} aria-haspopup="dialog">
            <span className="bd-type-badge" style={{backgroundColor:preset?.color}} title={preset?.name}>
              <Icon icon={preset?.icon ?? faTableColumns}/>
            </span>Change Column Type<Icon icon={faAngleRight} className="bd-menu-next"/>
          </button>}
          <button onClick={()=>{close();addColumn(c.id);}}><Icon icon={faCirclePlus}/>Add Column To The Right</button>
          <hr/>
          <button onClick={()=>{close();change({sort:[{key:c.id,desc:false}]});}}><Icon icon={faArrowDownAZ}/>Sort Ascending</button>
          <button onClick={()=>{close();change({sort:[{key:c.id,desc:true}]});}}><Icon icon={faArrowDownZA}/>Sort Descending</button>
          {i!==0 && <>
            <hr/>
            <button onClick={()=>{close();change({pinned:toggle(settings.pinned,c.id)});}}><Icon icon={frozen?faThumbtackSlash:faThumbtack}/>{frozen?"Unfreeze":"Freeze"} column</button>
            <button onClick={()=>{close();change({hidden:[...settings.hidden,c.id]});}}><Icon icon={faEyeSlash}/>Hide Column</button>
            {index>1 && <button onClick={()=>{close();reorder(c.id,index-1);}}><Icon icon={faArrowLeft}/>Move Left</button>}
            {index<columns.length-1 && <button onClick={()=>{close();reorder(c.id,index+1);}}><Icon icon={faArrowRight}/>Move Right</button>}
          </>}
          {!c.builtin && <hr/>}
          {!c.builtin && <button onClick={()=>{
            close();
            let name=c.name.slice(0,170)+" copy",n=2;
            while(columns.some(col=>col.name===name))name=c.name.slice(0,165)+" copy "+n++;
            void run({type:"duplicateBoardColumn",board:kind,columnId:c.id,name,copyValues:true},"Column duplicated");
          }}><Icon icon={faCopy}/>Duplicate Column</button>}
          {!linked && <button className="bd-remove-column" onClick={()=>{
            close();
            if(window.confirm("Delete "+c.name+" and all its values from this board?"))saveColumns(columns.filter(col=>col.id!==c.id));
          }}><Icon icon={faTrash}/>Delete Column</button>}
        </div>}</Menu>
        <span className="bd-resizer" onPointerDown={e=>startResize(e,c)} onDragStart={e=>{e.stopPropagation();e.preventDefault();}}/>
      </div>
    </th>;
  }
  return <>
    {!rows.length && !!all.length && <div className="bd-empty">No matching {kind} <button onClick={()=>change({search:"",status:"",person:"",priority:"",deadline:"",project:"",rules:[]})}>Clear Filters</button></div>}
    <div className="bd-scroll">
      {[...groupRows].map(([key,items],groupIndex)=>{
        const group=manual?board.groups.find(g=>g.id===key):undefined;
        const title=manual?group?.name||"Ungrouped":groupBy==="none"?"All "+kind:
          groupBy==="project"?related.find(project=>project.id===key)?.name??noProjectLabel:
          items.length?display(items[0],groupBy)||"Empty":key||"Items";
        const field=columns.find(c=>c.id===groupBy);
        const color=group?.color||(field && ["priority","label","status"].includes(field.type)?labelColor(field,title):accents[groupIndex%accents.length]);
        const collapsedKey=groupBy+"-"+key;
        const checked=items.length>0&&items.every(r=>selectedIds.has(r.id));
        const allowAdd=canCreate && canAssignGroup(key) && (manual || groupBy==="none" || editableGroup || (kind==="tasks" && emptyBoard)) &&
          !(role==="Employee" && groupBy==="status" && ["Done","In Review"].includes(key));
        const defaults=groupBy==="none"?{}:{[groupBy]:groupBy==="project" && !key?noProjectFilter:key};
        return <section className="bd-group" key={collapsedKey} style={{"--group":color,width:totalWidth} as CSSProperties}>
          <div className="bd-grouphead" onDragOver={e=>e.preventDefault()} onDrop={e=>onDrop(e,key)}>
            <button aria-expanded={!collapsed.includes(collapsedKey)} onClick={()=>collapse(toggle(collapsed,collapsedKey))}>
              <Icon icon={collapsed.includes(collapsedKey)?faAngleRight:faAngleDown}/><span>{title}</span>
            </button>
            <small>{items.length} {items.length===1?item:kind}</small>
            {group && <Menu compact icon={faEllipsis} label={title+" group menu"}>{close=><>
              <button onClick={()=>{close();setRenameGroup(group);}}>Rename Group</button>
              <label className="bd-check">Color<input type="color" defaultValue={group.color} onBlur={e=>void saveGroups(board.groups.map(g=>g.id===key?{...g,color:e.target.value}:g))}/></label>
              {[-1,1].map(dir=><button key={dir} disabled={!board.groups[groupIndex+dir]} onClick={()=>{
                close();
                const next=board.groups.slice();
                next.splice(groupIndex+dir,0,...next.splice(groupIndex,1));
                void saveGroups(next);
              }}>{dir===-1?"Move Up":"Move Down"}</button>)}
              <button onClick={()=>{close();if(window.confirm("Remove group? Its items will become ungrouped."))void saveGroups(board.groups.filter(g=>g.id!==key));}}>Remove Group</button>
            </>}</Menu>}
          </div>
          {!collapsed.includes(collapsedKey) && <table aria-label={title+" "+kind}>
            <colgroup><col style={{width:38}}/>{visible.map(c=><col key={c.id} style={{width:width(c)}}/>)}<col style={{width:48}}/></colgroup>
            <thead><tr>
              <th className="bd-marker"><input type="checkbox" aria-label={"Select "+title} disabled={!items.length || !items[0]?.editable} checked={checked}
                onChange={()=>{
                  const next=new Set(selectedIds);
                  for(const row of items) {
                    if(checked)next.delete(row.id);
                    else if(row.editable)next.add(row.id);
                  }
                  select([...next]);
                }}/></th>
              {visible.map(header)}
              <th><button className="bd-tool" title="Add Column" aria-label="Add column" onClick={()=>addColumn()}><Icon icon={faPlus}/></button></th>
            </tr></thead>
            <tbody>{items.map(row=>{
              const count=row.task?.subtasks.length??related.filter(t=>t.values.project===row.id).length;
              const showUpdates = !!row.task || !!row.project && projectAccess(row.project, employee);
              const updates = row.task ? row.task.comments.filter(comment => !comment.parentId).length : projectCounts.get(row.id) ?? 0;
              return <Fragment key={row.id}>
                <tr data-row={row.id} className={selectedIds.has(row.id)?"bd-selected":""} onDragOver={e=>e.preventDefault()} onDrop={e=>onDrop(e,key,row.id)}>
                  <td className="bd-marker"><input type="checkbox" aria-label={"Select "+row.name} checked={selectedIds.has(row.id)} disabled={!row.editable} onChange={()=>select(toggle(selected,row.id))}/></td>
                  {visible.map((c,i)=><td key={c.id} data-column={c.id} style={sticky(c,i)}>
                    {c.id==="name"?<div className="bd-namecell">
                      <span className="bd-grip" draggable={row.editable} onDragStart={e=>e.dataTransfer.setData("castle-row",row.id)}><Icon icon={faGripVertical}/></span>
                      {canExpand && <button className="bd-expand" aria-label={"Subitems for "+row.name} aria-expanded={expanded.includes(row.id)} onClick={()=>expand(toggle(expanded,row.id))}><Icon icon={expanded.includes(row.id)?faAngleDown:faAngleRight}/>{count||""}</button>}
                      <button className="bd-item-name" title={row.name} onClick={()=>open(row.id)}>{row.name}</button>
                      {showUpdates && <button className="bd-updates" title="Open Updates" aria-label={"Updates for "+row.name}
                        onClick={()=>open(row.id)}><Icon icon={faCommentDots}/>{updates > 0 && <span>{updates}</span>}</button>}
                      <Menu compact icon={faEllipsis} label={"Actions for "+row.name}>{close=><>
                        {showUpdates && <button onClick={()=>{close();open(row.id);}}>Open Updates</button>}
                        {!showUpdates && !row.editable && <button onClick={()=>{close();open(row.id);}}>Project Details</button>}
                        {row.editable && <>
                          <button onClick={()=>{close();setRename(row);}}>Rename</button>
                          {row.project && <button onClick={()=>{close();editProject(row);}}>Edit Project</button>}
                          <button onClick={()=>{close();bulk("duplicate",[row.id]);}}>Duplicate</button>
                          {role!=="Employee" && <button onClick={()=>{close();bulk("archive",[row.id]);}}>Archive</button>}
                          {role!=="Employee" && <button className="bd-delete" aria-haspopup="dialog"
                            onClick={()=>{close();bulk("delete",[row.id]);}}><Icon icon={faTrash}/>Delete</button>}
                        </>}
                      </>}</Menu>
                    </div>:<Cell row={row} column={c} rows={all} related={related} columns={columns} edit={edit} editProject={()=>editProject(row)}/>}
                  </td>)}
                  <td/>
                </tr>
                {canExpand && expanded.includes(row.id) && <tr><td className="bd-marker"/><td colSpan={visible.length+1}><Subitems row={row} related={related} onAddTask={()=>subtask(row.id)}/></td></tr>}
              </Fragment>;
            })}
            {allowAdd && <tr className="bd-addrow" onDragOver={e=>e.preventDefault()} onDrop={e=>onDrop(e,key)}>
              <td className="bd-marker"/><td colSpan={visible.length+1}><QuickAdd kind={kind} defaults={defaults} settings={settings} onDetails={create}/></td>
            </tr>}
            </tbody>
            {!!items.length && <tfoot><tr>
              <td className="bd-marker"/>
              {visible.map((c,i)=><td key={c.id} data-column={c.id} style={sticky(c,i)}>
                {c.id!=="name" && <Summary column={c} rows={items}/>}
              </td>)}
              <td/>
            </tr></tfoot>}
          </table>}
        </section>;
      })}
      <button className="bd-addgroup" onClick={addGroup}><Icon icon={faPlus}/> Add New Group</button>
    </div>
    {changing && <ChangeType kind={kind} column={changing} close={()=>setChanging(undefined)} onFormula={()=>setFormulaSource(changing.id)}/>}
    {editing && <ColumnSettings column={editing} onClose={closeSettings} onSave={c=>{saveColumns(columns.map(old=>old.id===c.id?c:old));closeSettings();}}/>}
    {rename && <NamePrompt title={"Rename "+item} initial={rename.name} onClose={()=>setRename(undefined)} onSave={name=>{void edit(rename.id,"name",name);setRename(undefined);}}/>}
    {renameGroup && <NamePrompt title="Rename Group" initial={renameGroup.name} onClose={()=>setRenameGroup(undefined)} onSave={name=>{void saveGroups(board.groups.map(g=>g.id===renameGroup.id?{...g,name}:g));setRenameGroup(undefined);}}/>}
  </>;
}
