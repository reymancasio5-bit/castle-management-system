"use client";

import { Fragment, useState, type CSSProperties, type DragEvent, type PointerEvent } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faAngleDown,faAngleRight,faArrowUp,faArrowDown,faCommentDots,faEllipsis,faGripVertical,faPlus } from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "../castle-context";
import { useWorkMutation } from "../work/mutations";
import { Menu,NamePrompt } from "./ui";
import { QuickAdd } from "./quick-add";
import { Cell,Subitems,Summary } from "./cells";
import { accents,labelColor,type BoardKind,type BoardRow,type BoardColumn,type DisplayValue,type Edit,type ViewSettings } from "./types";
import { ColumnSettings } from "./forms";
import type {BoardGroup} from "@/lib/domain";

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
  bulk:(action:"duplicate"|"archive",ids:string[])=>void;
  addGroup:()=>void;
}

export function BoardTable({kind,rows,all,related,visible,settings,change,selected,select,display,open,edit,editProject,canCreate,create,subtask,addColumn,saveColumns,bulk,addGroup}:TableProps) {
  const {workspace,role,notify}=useCastle();
  const {run}=useWorkMutation();
  const board=workspace.boards[kind],columns=board.columns;
  const [editing,setEditing]=useState<BoardColumn>();
  const [rename,setRename]=useState<BoardRow>();
  const [renameGroup,setRenameGroup]=useState<BoardGroup>();
  const [collapsed,collapse]=useState<string[]>([]);
  const [expanded,expand]=useState<string[]>([]);
  const [resize,setResize]=useState<{id:string;width:number}>();
  const groupBy=settings.groupBy;
  const manual=groupBy==="manual";
  const item=kind==="tasks"?"task":"project";
  const editableGroup=["status","priority","date","person","project"].includes(groupBy);
  const groupRows=new Map<string,BoardRow[]>();
  const groupKey=(row:BoardRow)=>manual?board.membership[row.id]||"":groupBy==="none"?"":editableGroup?row.values[groupBy]:display(row,groupBy);
  if(manual)board.groups.forEach(g=>groupRows.set(g.id,[]));
  for(const row of rows) {
    const key=groupKey(row);
    if(!groupRows.has(key))groupRows.set(key,[]);
    groupRows.get(key)!.push(row);
  }
  if(groupBy==="status" && !all.length)groupRows.set("To Do",[]);
  if(groupBy==="status" && role!=="Employee" && rows.length && !groupRows.has("Done"))groupRows.set("Done",[]);
  if(!groupRows.size && !all.length)groupRows.set("",[]);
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
    return <th key={c.id} style={sticky(c,i)} scope="col" data-column={c.id}
      draggable={i!==0} onDragStart={e=>e.dataTransfer.setData("castle-column",c.id)}
      onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();reorder(e.dataTransfer.getData("castle-column"),index);}}>
      <div className="bd-headcell">
        <button title={"Edit "+c.name} onClick={()=>setEditing(c)}>{c.name}{sort && <Icon icon={sort.desc?faArrowDown:faArrowUp}/>}</button>
        <Menu compact label={c.name+" column menu"} icon={faEllipsis}>{close=><>
          <button onClick={()=>{close();setEditing(c);}}>Edit column</button>
          <button onClick={()=>{close();addColumn(c.id);}}>Add column to the right</button>
          <button onClick={()=>{close();change({sort:[{key:c.id,desc:false}]});}}>Sort ascending</button>
          <button onClick={()=>{close();change({sort:[{key:c.id,desc:true}]});}}>Sort descending</button>
          {i!==0 && <>
            <button onClick={()=>{close();change({pinned:toggle(settings.pinned,c.id)});}}>{settings.pinned.includes(c.id)?"Unfreeze":"Freeze"} column</button>
            <button onClick={()=>{close();change({hidden:[...settings.hidden,c.id]});}}>Hide column</button>
            {index>1 && <button onClick={()=>{close();reorder(c.id,index-1);}}>Move left</button>}
            {index<columns.length-1 && <button onClick={()=>{close();reorder(c.id,index+1);}}>Move right</button>}
          </>}
          {!c.builtin && <button onClick={()=>{
            close();
            let name=c.name.slice(0,170)+" copy",n=2;
            while(columns.some(col=>col.name===name))name=c.name.slice(0,165)+" copy "+n++;
            void run({type:"duplicateBoardColumn",board:kind,columnId:c.id,name,copyValues:true},"Column duplicated");
          }}>Duplicate column</button>}
          {!c.builtin && <button onClick={()=>{
            close();
            if(window.confirm("Delete "+c.name+" and all its values from this board?"))saveColumns(columns.filter(col=>col.id!==c.id));
          }}>Delete column</button>}
        </>}</Menu>
        <span className="bd-resizer" onPointerDown={e=>startResize(e,c)} onDragStart={e=>{e.stopPropagation();e.preventDefault();}}/>
      </div>
    </th>;
  }
  return <>
    {!rows.length && !!all.length && <div className="bd-empty">No matching {kind} <button onClick={()=>change({search:"",status:"",person:"",priority:"",deadline:"",project:"",rules:[]})}>Clear filters</button></div>}
    <div className="bd-scroll">
      {[...groupRows].map(([key,items],groupIndex)=>{
        const group=manual?board.groups.find(g=>g.id===key):undefined;
        const title=manual?group?.name||"Ungrouped":groupBy==="none"?"All "+kind:items.length?display(items[0],groupBy)||"Empty":key||"Items";
        const field=columns.find(c=>c.id===groupBy);
        const color=group?.color||(field && ["priority","label","status"].includes(field.type)?labelColor(field,title):accents[groupIndex%accents.length]);
        const collapsedKey=groupBy+"-"+key;
        const checked=items.length>0&&items.every(r=>selected.includes(r.id));
        const allowAdd=canCreate && (manual || groupBy==="none" || editableGroup) && !(role==="Employee" && ["Done","In Review"].includes(key));
        const defaults=groupBy==="none"?{}:{[groupBy]:key};
        return <section className="bd-group" key={collapsedKey} style={{"--group":color,width:totalWidth} as CSSProperties}>
          <div className="bd-grouphead" onDragOver={e=>e.preventDefault()} onDrop={e=>onDrop(e,key)}>
            <button aria-expanded={!collapsed.includes(collapsedKey)} onClick={()=>collapse(toggle(collapsed,collapsedKey))}>
              <Icon icon={collapsed.includes(collapsedKey)?faAngleRight:faAngleDown}/><span>{title}</span>
            </button>
            <small>{items.length} {items.length===1?item:kind}</small>
            {group && <Menu compact icon={faEllipsis} label={title+" group menu"}>{close=><>
              <button onClick={()=>{close();setRenameGroup(group);}}>Rename group</button>
              <label className="bd-check">Color<input type="color" defaultValue={group.color} onBlur={e=>void saveGroups(board.groups.map(g=>g.id===key?{...g,color:e.target.value}:g))}/></label>
              {[-1,1].map(dir=><button key={dir} disabled={!board.groups[groupIndex+dir]} onClick={()=>{
                close();
                const next=board.groups.slice();
                next.splice(groupIndex+dir,0,...next.splice(groupIndex,1));
                void saveGroups(next);
              }}>{dir===-1?"Move up":"Move down"}</button>)}
              <button onClick={()=>{close();if(window.confirm("Remove group? Its items will become ungrouped."))void saveGroups(board.groups.filter(g=>g.id!==key));}}>Remove group</button>
            </>}</Menu>}
          </div>
          {!collapsed.includes(collapsedKey) && <table aria-label={title+" "+kind}>
            <colgroup><col style={{width:38}}/>{visible.map(c=><col key={c.id} style={{width:width(c)}}/>)}<col style={{width:48}}/></colgroup>
            <thead><tr>
              <th className="bd-marker"><input type="checkbox" aria-label={"Select "+title} disabled={!items.length || !items[0]?.editable} checked={checked}
                onChange={()=>select(checked?selected.filter(id=>!items.some(r=>r.id===id)):[...new Set([...selected,...items.map(r=>r.id)])])}/></th>
              {visible.map(header)}
              <th><button className="bd-tool" title="Add column" aria-label="Add column" onClick={()=>addColumn()}><Icon icon={faPlus}/></button></th>
            </tr></thead>
            <tbody>{items.map(row=>{
              const count=row.task?.subtasks.length??related.filter(t=>t.values.project===row.id).length;
              return <Fragment key={row.id}>
                <tr data-row={row.id} className={selected.includes(row.id)?"bd-selected":""} onDragOver={e=>e.preventDefault()} onDrop={e=>onDrop(e,key,row.id)}>
                  <td className="bd-marker"><input type="checkbox" aria-label={"Select "+row.name} checked={selected.includes(row.id)} disabled={!row.editable} onChange={()=>select(toggle(selected,row.id))}/></td>
                  {visible.map((c,i)=><td key={c.id} data-column={c.id} style={sticky(c,i)}>
                    {c.id==="name"?<div className="bd-namecell">
                      <span className="bd-grip" draggable={row.editable} onDragStart={e=>e.dataTransfer.setData("castle-row",row.id)}><Icon icon={faGripVertical}/></span>
                      <button className="bd-expand" aria-label={"Subitems for "+row.name} aria-expanded={expanded.includes(row.id)} onClick={()=>expand(toggle(expanded,row.id))}><Icon icon={expanded.includes(row.id)?faAngleDown:faAngleRight}/>{count||""}</button>
                      <button className="bd-item-name" title={row.name} onClick={()=>open(row.id)}>{row.name}</button>
                      <button title="Open details and updates" aria-label={"Updates for "+row.name} onClick={()=>open(row.id)}><Icon icon={faCommentDots}/>{row.task?.comments.length||""}</button>
                      <Menu compact icon={faEllipsis} label={"Actions for "+row.name}>{close=><>
                        <button onClick={()=>{close();open(row.id);}}>Open details</button>
                        {row.editable && <>
                          <button onClick={()=>{close();setRename(row);}}>Rename</button>
                          {row.project && <button onClick={()=>{close();editProject(row);}}>Edit project</button>}
                          <button onClick={()=>{close();bulk("duplicate",[row.id]);}}>Duplicate</button>
                          {role!=="Employee" && <button onClick={()=>{close();bulk("archive",[row.id]);}}>Archive</button>}
                        </>}
                      </>}</Menu>
                    </div>:<Cell row={row} column={c} rows={all} related={related} columns={columns} edit={edit} editProject={()=>editProject(row)}/>}
                  </td>)}
                  <td/>
                </tr>
                {expanded.includes(row.id) && <tr><td className="bd-marker"/><td colSpan={visible.length+1}><Subitems row={row} related={related} onAddTask={()=>subtask(row.id)}/></td></tr>}
              </Fragment>;
            })}
            {allowAdd && <tr className="bd-addrow" onDragOver={e=>e.preventDefault()} onDrop={e=>onDrop(e,key)}>
              <td className="bd-marker"/><td colSpan={visible.length+1}><QuickAdd kind={kind} defaults={defaults} settings={settings} onDetails={()=>create(defaults)}/></td>
            </tr>}
            </tbody>
            {!!items.length && <tfoot><tr><td colSpan={2}/>{visible.slice(1).map(c=><td key={c.id}><Summary column={c} rows={items}/></td>)}<td/></tr></tfoot>}
          </table>}
        </section>;
      })}
      <button className="bd-addgroup" onClick={addGroup}><Icon icon={faPlus}/> Add new group</button>
    </div>
    {editing && <ColumnSettings column={editing} onClose={()=>setEditing(undefined)} onSave={c=>{saveColumns(columns.map(old=>old.id===c.id?c:old));setEditing(undefined);}}/>}
    {rename && <NamePrompt title={"Rename "+item} initial={rename.name} onClose={()=>setRename(undefined)} onSave={name=>{void edit(rename.id,"name",name);setRename(undefined);}}/>}
    {renameGroup && <NamePrompt title="Rename group" initial={renameGroup.name} onClose={()=>setRenameGroup(undefined)} onSave={name=>{void saveGroups(board.groups.map(g=>g.id===renameGroup.id?{...g,name}:g));setRenameGroup(undefined);}}/>}
  </>;
}
