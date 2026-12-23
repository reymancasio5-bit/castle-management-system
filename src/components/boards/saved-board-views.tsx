"use client";

import { useState } from "react";
import { z } from "zod";
import { Bookmark, Plus, RotateCcw, Trash2 } from "lucide-react";
import { faBookmark } from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "../castle-context";
import { Menu, Modal } from "./ui";
import styles from "./standalone-board.module.css";

const saved = z.object({
  name:z.string().trim().min(1).max(180),
  mode:z.enum(["table","kanban","calendar"]),
  search:z.string(), field:z.string(), filter:z.string(),
  filterMode:z.enum(["contains","exact","empty","notEmpty","excludes"]),
  sort:z.object({column:z.string(),desc:z.boolean()}).optional(),
  grouping:z.string(), hidden:z.array(z.string()), viewColumn:z.string().optional(),
});
type SavedView = z.infer<typeof saved>;
export type BoardPreferences = Omit<SavedView,"name">;

function readViews(key:string) {
  try {return z.array(saved).parse(JSON.parse(localStorage.getItem(key) ?? "[]"));}
  catch {return [];}
}

export function SavedBoardViews({storageKey,current,apply}:{
  storageKey:string; current:BoardPreferences; apply:(view?:BoardPreferences)=>void;
}) {
  const {notify} = useCastle();
  const [views,setViews] = useState(()=>readViews(storageKey));
  const [saving,setSaving] = useState(false);
  const [draft,setDraft] = useState("");
  const name = draft.trim();
  const taken = views.some(view=>view.name.toLocaleLowerCase()===name.toLocaleLowerCase());
  const [remove,setRemove] = useState<string>();
  function write(list:SavedView[]) {
    try {
      localStorage.setItem(storageKey,JSON.stringify(list));
      setViews(list);
      return true;
    } catch {
      notify("Could not save this view. Check your browser storage.");
      return false;
    }
  }
  function save() {
    if(!name || taken) return;
    if(write([...views,{...current,name}])) {
      setSaving(false);
      notify("View saved on this device");
    }
  }
  return <>
    <Menu label="Saved Views" icon={faBookmark}>{close=><div className={styles.saved}>
      <small>Personal views on this device</small>
      {views.map(view=><div key={view.name}>
        <button title={view.name} onClick={()=>{apply(view);close();}}><Bookmark size={14}/><span>{view.name}</span></button>
        <button aria-label={"Remove view "+view.name} onClick={()=>{setRemove(view.name);close();}}><Trash2 size={14}/></button>
      </div>)}
      <button onClick={()=>{setDraft("");setSaving(true);close();}}><Plus size={15}/>Save Current View</button>
      <button onClick={()=>{apply();close();}}><RotateCcw size={14}/>Reset View</button>
    </div>}</Menu>
    {saving && <Modal title="Save Current View" onClose={()=>setSaving(false)}>
      <form className="bd-form" onSubmit={e=>{e.preventDefault();save();}}>
        <p>Keep your current view, search, filter, sort, grouping and hidden columns in this browser.</p>
        <label>View Name<input autoFocus required maxLength={180} value={draft} onChange={e=>setDraft(e.target.value)}/></label>
        {taken && <p role="alert">A view with that name already exists.</p>}
        <footer><button type="button" onClick={()=>setSaving(false)}>Cancel</button>
          <button className="bd-primary" disabled={!name || taken}>Save View</button>
        </footer>
      </form>
    </Modal>}
    {remove && <Modal title="Remove Saved View?" onClose={()=>setRemove(undefined)}>
      <div className="bd-form">
        <p>Remove “{remove}” from your saved views? The board and its items will stay in place.</p>
        <footer><button onClick={()=>setRemove(undefined)}>Cancel</button>
          <button className={styles.danger} onClick={()=>{
            if(write(views.filter(view=>view.name!==remove))) setRemove(undefined);
          }}>Remove View</button>
        </footer>
      </div>
    </Modal>}
  </>;
}
