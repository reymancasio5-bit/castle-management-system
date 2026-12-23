"use client";

import { useId, useState, type FormEvent } from "react";
import { ArchiveRestore, CornerDownRight, Search, Trash2 } from "lucide-react";
import type { BoardAction, BoardColumn, StandaloneBoard } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { packList, readList } from "@/lib/workspace-lists";
import { useCastle } from "../castle-context";
import { Modal } from "./ui";
import styles from "./standalone-board.module.css";

export type BatchKind = "moveItems" | "duplicateItems" | "deleteItems" | "archiveItems" | "setCells";
export type ItemPanel =
  | { kind:"item"; rowId?:string; groupId?:string; parentId?:string; defaults?:Record<string,string> }
  | { kind:"batch"; operation:BatchKind; ids:string[] }
  | { kind:"archived" };

type Common = { board:StandaloneBoard; close:()=>void };
type Save = (action: BoardAction, message: string) => Promise<boolean>;

export function PeopleList({id}: {id:string}) {
  const {workspace} = useCastle();
  return <datalist id={id}>{workspace.employees.filter(isActiveMember).map(p =>
    <option key={p.id} value={p.name}>{p.title}</option>)}</datalist>;
}

// Store tags and named links using the same list format as the import mapper.
function Field({column, value, update, people}: {
  column:BoardColumn; value:string; update:(next:string)=>void; people:string;
}) {
  const {type, name} = column;
  if (type === "link") {
    const [url="", caption=""] = readList(value);
    return <div className={styles.pair}>
      <label>{name}<input type="url" value={url} required={!!caption} placeholder="https://"
        onChange={e=>update(e.target.value || caption ? packList([e.target.value,caption]) : "")}/></label>
      <label>Link Text<input value={caption} onChange={e=>update(e.target.value || url ? packList([url,e.target.value]) : "")}/></label>
    </div>;
  }
  if (type === "tags") return <label>{name}
    <input defaultValue={readList(value).join(", ")} placeholder="Separate tags with commas"
      onChange={e=>update(packList([...new Set(e.target.value.split(/[,，]/).map(s=>s.trim()).filter(Boolean))]))}/>
  </label>;
  if (type === "label" || type === "checkbox") {
    return <label>{name}<select value={value} onChange={e=>update(e.target.value)}>
      <option value="">None</option>
      {type === "checkbox" ? <><option value="true">Checked</option><option value="false">Unchecked</option></>
        : column.options?.map((label,i)=><option key={label} value={label}>{column.colors?.[i] ? "● " : ""}{label}</option>)}
    </select></label>;
  }
  if (type === "long-text" || (type === "text" && value.includes("\n"))) return <label className={styles.full}>{name}
    <textarea rows={3} maxLength={32000} defaultValue={value} onChange={e=>update(e.target.value)}/></label>;
  const inputType = type === "numbers" ? "number" : type === "email" || type === "date" ? type : "text";
  return <label>{name}<input type={inputType} step={type === "numbers" ? "any" : undefined}
    list={type === "person-name" ? people : undefined} defaultValue={value} maxLength={32000}
    onChange={e=>update(e.target.value)}/></label>;
}

function GroupSelect({board,value,change}: {board:StandaloneBoard;value:string;change:(id:string)=>void}) {
  return <label>Group<select value={value} onChange={e=>change(e.target.value)}>
    {board.groups.map(g=><option value={g.id} key={g.id}>{g.name}</option>)}
    <option value="">{board.groups.length ? "Ungrouped" : "All Items"}</option>
  </select></label>;
}

function ItemEditor({board, panel, close, save, busy, error}: Common & {
  panel:Extract<ItemPanel,{kind:"item"}>;save:Save;busy:boolean;error:string;
}) {
  const [row] = useState(()=>board.rows.find(r=>r.id===panel.rowId));
  const parentId = row?.parentId ?? panel.parentId;
  const parent = parentId ? board.rows.find(r=>r.id===parentId) : undefined;
  const [name,setName] = useState(row?.cells.name ?? "");
  const [group,setGroup] = useState(row?.groupId ?? panel.groupId ?? "");
  const [changes,setChanges] = useState<Record<string,string>>(panel.defaults ?? {});
  const people = useId();
  const title = row ? "Edit Item" : parentId ? "New Subitem" : "New Item";
  async function submit(e:FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    const cells = Object.fromEntries(Object.entries(changes).filter(([id,v])=>v !== (row?.cells[id] ?? "")));
    if (await save({kind:"saveItem", rowId:row?.id, name:name.trim(), cells, groupId:parent?.groupId ?? (group || undefined),
      parentId}, row ? "Item updated" : "Item added")) close();
  }
  return <Modal title={title} onClose={close} busy={busy} className={styles.editor}>
    <form className="bd-form" onSubmit={submit}>
      {parent && <p className={styles.parent}><CornerDownRight size={15}/>{parent.cells.name}</p>}
      <label>Item Name<input autoFocus required value={name} maxLength={32000} onChange={e=>setName(e.target.value)}/></label>
      {!parentId && !!board.groups.length && <GroupSelect board={board} value={group} change={setGroup}/>}
      <PeopleList id={people}/>
      <div className={styles.fields}>
        {board.columns.slice(1).map(c=><Field key={c.id} column={c} people={people}
          value={changes[c.id] ?? row?.cells[c.id] ?? ""} update={v=>setChanges(prev=>({...prev,[c.id]:v}))}/>)}
      </div>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="bd-primary" disabled={busy || !name.trim()}>{row ? "Save Changes" : parentId ? "Add Subitem" : "Add Item"}</button>
      </footer>
    </form>
  </Modal>;
}

const verbs = {moveItems:"Move", duplicateItems:"Duplicate", archiveItems:"Archive", deleteItems:"Delete", setCells:"Edit"};
function BatchDialog({board,panel,close,save,busy,error}: Common & {
  panel:Extract<ItemPanel,{kind:"batch"}>; save:Save;busy:boolean;error:string;
}) {
  const {ids,operation} = panel;
  const selected = new Set(ids);
  const targets = board.rows.filter(r=>selected.has(r.id));
  const children = board.rows.filter(r=>r.parentId && selected.has(r.parentId) && !selected.has(r.id));
  const [group,setGroup] = useState(board.groups[0]?.id ?? "");
  const [field,setField] = useState(board.columns[1]?.id);
  const column = board.columns.find(c=>c.id===field);
  const [value,setValue] = useState("");
  const people = useId();
  const title = verbs[operation] + " " + (ids.length === 1 ? "Item" : "Items");
  const edit = operation === "setCells";
  const remove = operation === "deleteItems";
  async function submit(e:FormEvent) {
    e.preventDefault();
    const action:BoardAction = operation === "moveItems" ? {kind:operation, rowIds:ids, groupId:group || undefined}
      : operation === "setCells" ? {kind:operation, rowIds:ids, columnId:field, value}
      : {kind:operation, rowIds:ids};
    if (await save(action, "Board updated")) close();
  }
  return <Modal title={title} onClose={close} busy={busy}>
    <form className="bd-form" onSubmit={submit}>
      <p className={styles.target}>{ids.length === 1 ? targets[0]?.cells.name : ids.length+" selected items"}
        {!edit && !!children.length && " · Includes "+children.length+" linked subitems"}</p>
      {operation === "moveItems" && <>
        <GroupSelect board={board} value={group} change={setGroup}/>
        {targets.some(r=>r.parentId && !selected.has(r.parentId)) && <p>Moving a subitem on its own makes it a top-level item.</p>}
      </>}
      {edit && <>
        <label>Column<select value={field} onChange={e=>{setField(e.target.value);setValue("");}}>
          {board.columns.slice(1).map(c=><option value={c.id} key={c.id}>{c.name}</option>)}
        </select></label>
        <PeopleList id={people}/>
        {column && <Field key={field} column={column} value={value} update={setValue} people={people}/>}
        <p>{value ? "This value will replace the selected cells." : "Saving an empty value clears the selected cells."}</p>
      </>}
      {remove && <p>This permanently deletes the selected items, their subitems and all their updates. Use Archive to keep a copy.</p>}
      {operation === "archiveItems" && <p>You can restore these items from Archived Items.</p>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className={remove ? styles.danger : "bd-primary"} disabled={busy || targets.length!==ids.length || (edit && !column)}>
          {edit ? value ? "Apply Changes" : "Clear Cells" : verbs[operation]}
        </button></footer>
    </form>
  </Modal>;
}

function Archive({board,close,save,busy,error}:Common & {save:Save;busy:boolean;error:string}) {
  const [search,setSearch] = useState("");
  const [remove,setRemove] = useState<string>();
  const [limit,setLimit] = useState(50);
  const archived = new Set(board.rows.filter(r=>r.archived).map(r=>r.id));
  const rows = board.rows.filter(r=>r.archived && (!r.parentId || !archived.has(r.parentId)) &&
    r.cells.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <Modal title="Archived Items" onClose={close} busy={busy}>
    <label className="bd-search"><Search size={16}/><input type="search" value={search} placeholder="Find an item"
      aria-label="Search Archived Items" onChange={e=>setSearch(e.target.value)}/></label>
    {error && <p role="alert">{error}</p>}
    <div className={styles.archived}>
      {rows.slice(0,limit).map(row=><div key={row.id}>
        <span>{row.cells.name}</span>
        {remove===row.id ? <>
          <button disabled={busy} onClick={()=>setRemove(undefined)}>Cancel</button>
          <button className={styles.danger} disabled={busy}
            onClick={()=>void save({kind:"deleteItems",rowIds:[row.id]},"Item permanently deleted")}>Delete Permanently</button>
        </> : <>
          <button disabled={busy} onClick={()=>void save({kind:"restoreItems",rowIds:[row.id]},"Item restored")}><ArchiveRestore size={15}/>Restore</button>
          <button aria-label={"Delete "+row.cells.name} disabled={busy} onClick={()=>setRemove(row.id)}><Trash2 size={15}/></button>
        </>}
      </div>)}
      {!rows.length && <p>{search ? "No matching archived items." : "No archived items."}</p>}
      {rows.length>limit && <button className="bd-tool" onClick={()=>setLimit(limit+50)}>Show More</button>}
    </div>
  </Modal>;
}

export function ItemDialog({board,panel,close}:Common & {panel:ItemPanel}) {
  const {mutate} = useCastle();
  const [revision] = useState(board.revision ?? 0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const save:Save = async (action,message)=>{
    if (busy) return false;
    setBusy(true);setError("");
    try {
      await mutate({type:"changeBoard",boardId:board.id,action,
        revision:panel.kind==="archived" ? (board.revision??0) : revision}, message);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save changes.");
      return false;
    } finally {setBusy(false);}
  };
  const props = {board,save,close,busy,error};
  if (panel.kind==="archived") return <Archive {...props}/>;
  if (panel.kind==="batch") return <BatchDialog panel={panel} {...props}/>;
  return <ItemEditor panel={panel} {...props}/>;
}
