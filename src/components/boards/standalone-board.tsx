"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown, ChevronsLeft, ChevronsRight, Columns3, FileUp, FolderOpen, LockKeyhole, Copy, Pencil, Trash2,
  PanelLeft, Plus, RefreshCw, Search, Table2, Users,
} from "lucide-react";
import { faEllipsis } from "@fortawesome/free-solid-svg-icons";
import { canManage, visibleStandaloneBoards } from "@/lib/board-import";
import type { BoardAction, StandaloneBoard } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { ImportCsv } from "./import-csv";
import { Menu, Modal } from "./ui";
import { StandaloneTable } from "./standalone-table";
import { BoardUpdatesPanel } from "./board-updates";
import "./board.css";
import styles from "./standalone-board.module.css";

function BoardList({boards, selected, onSelect, onNew}: {
  boards: StandaloneBoard[]; selected?: string; onSelect: (id: string) => void; onNew: () => void;
}) {
  const [search, setSearch] = useState("");
  const matching = boards.filter(b => b.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <>
    <label className={styles.find}><Search size={16}/>
      <input type="search" aria-label="Find a board" placeholder="Find a board" value={search} onChange={e => setSearch(e.target.value)}/>
    </label>
    <div className={styles.section}><strong>Content</strong>
      <button className="bd-tool" aria-label="New Board" title="New Board" onClick={onNew}><Plus size={17}/></button>
    </div>
    <nav aria-label="Boards" className={styles.list}>
      {[true, false].map(shared => {
        const group = matching.filter(b => b.shared === shared);
        if (!group.length) return null;
        return <details open key={String(shared)}>
          <summary><ChevronDown size={14}/>{shared ? <FolderOpen size={16}/> : <LockKeyhole size={15}/>}
            {shared ? "Workspace Boards" : "Private Boards"}</summary>
          {group.map(board => <a key={board.id} title={board.name} href={"#castle/board/" + board.id}
            aria-current={board.id === selected ? "page" : undefined} onClick={() => onSelect(board.id)}>
            <Columns3 size={15}/><span>{board.name}</span>
          </a>)}
        </details>;
      })}
      {!matching.length && <p>{boards.length ? "No Matching Boards" : "No Boards Yet"}</p>}
    </nav>
  </>;
}


type Operation = "new" | "rename" | "share" | "duplicate" | "delete";
function BoardDialog({operation,board,close,select}:{
  operation:Operation; board?:StandaloneBoard; close:()=>void; select:(id:string)=>void;
}) {
  const {mutate} = useCastle();
  const [snapshot] = useState(board);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [name,setName] = useState(operation==="rename" ? snapshot!.name :
    operation==="duplicate" ? snapshot!.name.slice(0,173)+" (Copy)" : "");
  const [shared,setShared] = useState(false);
  const title = {new:"New Board",rename:"Rename Board",share:snapshot?.shared ? "Make Private":"Share With Workspace",
    duplicate:"Duplicate Board", delete:"Delete Board"}[operation];
  const submit = operation==="new" ? "Create Board" : operation==="rename" ? "Save" : title;
  const removing = operation==="delete";
  async function save(event:FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);setError("");
    try {
      const id = crypto.randomUUID();
      if (operation==="new") await mutate({type:"createBoard",id,name:name.trim(),shared},"Board created");
      else if (operation==="rename") await mutate({type:"renameBoard",boardId:snapshot!.id,name:name.trim()},"Board renamed");
      else if (snapshot) {
        const action:BoardAction = operation==="share" ? {kind:"setSharing",shared:!snapshot.shared} :
          removing ? {kind:"deleteBoard"} : {kind:"duplicateBoard",id,name:name.trim()};
        await mutate({type:"changeBoard",boardId:snapshot.id,revision:snapshot.revision??0,action},
          removing ? "Board deleted" : operation==="share" ? "Board visibility updated" : "Board duplicated");
      }
      if (removing) select("");
      else if (operation==="new" || operation==="duplicate") select(id);
      close();
    } catch (e) {
      setBusy(false);setError(e instanceof Error ? e.message : "Could not save this board.");
    }
  }
  return <Modal title={title} onClose={close} busy={busy}>
    <form className="bd-form" onSubmit={save}>
      {operation==="share" ? <p>{snapshot?.shared
        ? "Only the board owner and administrators will have access. Other workspace members will lose access."
        : "Everyone with Board access will be able to read and edit the items, including their updates and subitems."}</p> :
        <>
          {removing && <p>All groups, items, archived rows and conversations on this board will be permanently deleted.
            Enter <strong>{snapshot!.name}</strong> to confirm.</p>}
          <label>Board Name<input autoFocus required value={name} maxLength={180} onChange={e=>setName(e.target.value)}/></label>
        </>}
      {operation==="new" && <label className="bd-check"><input type="checkbox" checked={shared}
        onChange={e=>setShared(e.target.checked)}/>Share With Workspace</label>}
      {operation==="duplicate" && <p>The new board is private. You can share it later from Board Options.</p>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button disabled={busy || (operation!=="share" && !name.trim()) || (removing && name!==snapshot!.name)}
          className={removing ? styles.danger : "bd-primary"}>{submit}</button>
      </footer>
    </form>
  </Modal>;
}

const collapsedKey = "castle-board-list-collapsed";

export default function StandaloneBoards({section,boardUpdates}: {
  section?: string; boardUpdates?: {boardId:string; rowId:string; updateId?:string};
}) {
  const {workspace, employee, notify} = useCastle();
  const client = useQueryClient();
  const [refreshing,setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    try {
      await client.invalidateQueries({queryKey:["workspace"],exact:true},{throwOnError:true});
      notify("Board refreshed");
    } catch { notify("Could not refresh this board. Please try again."); }
    finally { setRefreshing(false); }
  }
  const boards = visibleStandaloneBoards(workspace, employee) ?? [];
  const selectedKey = "castle-last-board-" + employee.id;
  const [last, setLast] = useState(() => {
    try { return localStorage.getItem(selectedKey); } catch { return null; }
  });
  const board = boards.find(b => b.id === (section || last)) ?? boards[0];
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(collapsedKey) === "true"; } catch { return false; }
  });
  const [dialog, setDialog] = useState<"import" | Operation | "boards">();
  const close = () => setDialog(undefined);
  const openImport = () => setDialog("import");
  function remember(id: string) {
    setLast(id);
    try { localStorage.setItem(selectedKey, id); } catch { /* Keep the current selection in memory. */ }
  }
  function toggle() {
    setCollapsed(!collapsed);
    try { localStorage.setItem(collapsedKey, String(!collapsed)); } catch { /* Storage may be disabled. */ }
  }
  const list = <BoardList boards={boards} selected={board?.id} onNew={() => setDialog("new")} onSelect={id => {remember(id); close();}}/>;
  const manage = !!board && canManage(board,employee);
  function navigate(id:string) {
    remember(id);
    window.location.assign(id ? "#castle/board/"+id : "#castle/board");
    close();
  }
  return <div className={"bd-theme " + styles.layout}>
    {!collapsed && <aside className={styles.sidebar}>
      <div className={styles.section}><h2>Boards</h2>
        <button className="bd-tool" title="Hide Board List" aria-label="Hide board list" onClick={toggle}><ChevronsLeft size={18}/></button>
      </div>
      {list}
    </aside>}
    <div className={styles.main}>
      <header className={styles.heading}>
        {collapsed && <button className={"bd-tool " + styles.desktop} title="Show Board List" aria-label="Show board list" onClick={toggle}>
          <ChevronsRight size={18}/>
        </button>}
        <button className={"bd-tool " + styles.mobile} aria-label="Show boards" onClick={() => setDialog("boards")}><PanelLeft size={18}/></button>
        <h1 title={board?.name}>{board?.name ?? "Board"}</h1>
        {board && manage && <Menu compact label="Board Options" icon={faEllipsis}>{dismiss =>
          <>
            <button onClick={() => {dismiss(); setDialog("rename");}}><Pencil size={15}/>Rename Board</button>
            <button onClick={() => {dismiss(); setDialog("duplicate");}}><Copy size={15}/>Duplicate Board</button>
            <button onClick={() => {dismiss(); setDialog("share");}}>
              {board.shared ? <><LockKeyhole size={15}/>Make Private</> : <><Users size={15}/>Share With Workspace</>}
            </button>
            <button className="bd-delete" onClick={() => {dismiss(); setDialog("delete");}}><Trash2 size={15}/>Delete Board</button>
          </>}
        </Menu>}
        {board && <>
          <button className={"bd-tool " + styles.import} aria-label="Refresh Board" title="Refresh Board"
            disabled={refreshing} onClick={refresh}><RefreshCw size={15}/></button>
          <button className="bd-tool" onClick={openImport}><FileUp size={16}/>Import</button>
        </>}
      </header>
      {board ? <StandaloneTable board={board} key={board.id}/> : <section className={styles.empty}>
        <Table2 size={42} strokeWidth={1.4}/>
        <h2>Create Your First Board</h2>
        <p>Start with a blank board or import a CSV or Excel file. You can edit the groups, columns and items after importing.</p>
        <div className={styles.emptyActions}>
          <button className="bd-primary bd-tool" onClick={openImport}><FileUp size={16}/>Import</button>
          <button className="bd-tool" onClick={()=>setDialog("new")}><Plus size={16}/>Create Board</button>
        </div>
      </section>}
    </div>
    {dialog === "boards" && <Modal title="Boards" onClose={close}><div className={styles.picker}>{list}</div></Modal>}
    {boardUpdates && <BoardUpdatesPanel key={JSON.stringify([boardUpdates.boardId,boardUpdates.rowId,boardUpdates.updateId])}
      {...boardUpdates} onClose={()=>{
        window.history.replaceState(null,"","#castle/board"+(board ? "/"+board.id : ""));
        window.dispatchEvent(new Event("hashchange"));
      }}/>}
    {dialog === "import" && <ImportCsv onClose={close} onImported={({id}) => navigate(id)}/>}
    {dialog && dialog !== "import" && dialog !== "boards" && (dialog==="new" || manage) &&
      <BoardDialog operation={dialog} board={board} close={close} select={navigate}/>}
  </div>;
}
