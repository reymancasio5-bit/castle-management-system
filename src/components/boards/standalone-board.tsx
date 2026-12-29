"use client";

import { useState, type FormEvent } from "react";
import {
  ChevronDown, ChevronsLeft, ChevronsRight, Columns3, FileUp, FolderOpen, Copy, Pencil, Trash2,
  PanelLeft, Plus, Search, Table2,
} from "lucide-react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faEllipsis, faRobot } from "@fortawesome/free-solid-svg-icons";
import { canManage, visibleStandaloneBoards } from "@/lib/board-import";
import type { BoardAction, StandaloneBoard } from "@/lib/domain";
import { hasPage } from "@/lib/page-access";
import { useCastle } from "../castle-context";
import { ImportCsv } from "./import-csv";
import { Menu, Modal } from "./ui";
import { StandaloneTable } from "./standalone-table";
import { StandaloneAutomations } from "./standalone-automations";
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
      {matching.length ? <details open>
        <summary><ChevronDown size={14}/><FolderOpen size={16}/>Workspace Boards</summary>
        {matching.map(board => <a key={board.id} title={board.name} href={"#castle/board/" + board.id}
          aria-current={board.id === selected ? "page" : undefined} onClick={() => onSelect(board.id)}>
          <Columns3 size={15}/><span>{board.name}</span>
        </a>)}
      </details> : <p>{boards.length ? "No Matching Boards" : "No Boards Yet"}</p>}
    </nav>
  </>;
}


type Operation = "new" | "rename" | "duplicate" | "delete";
function BoardDialog({operation,board,close,select}:{
  operation:Operation; board?:StandaloneBoard; close:()=>void; select:(id:string)=>void;
}) {
  const {mutate} = useCastle();
  const [snapshot] = useState(board);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [name,setName] = useState(operation==="rename" ? snapshot!.name :
    operation==="duplicate" ? snapshot!.name.slice(0,173)+" (Copy)" : "");
  const title = {new:"New Board",rename:"Rename Board",
    duplicate:"Duplicate Board", delete:"Delete Board"}[operation];
  const submit = operation==="new" ? "Create Board" : operation==="rename" ? "Save" : title;
  const removing = operation==="delete";
  async function save(event:FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);setError("");
    try {
      const id = crypto.randomUUID();
      if (operation==="new") await mutate({type:"createBoard",id,name:name.trim(),shared:true},"Board created");
      else if (operation==="rename") await mutate({type:"renameBoard",boardId:snapshot!.id,name:name.trim()},"Board renamed");
      else if (snapshot) {
        const action:BoardAction = removing ? {kind:"deleteBoard"} : {kind:"duplicateBoard",id,name:name.trim()};
        await mutate({type:"changeBoard",boardId:snapshot.id,revision:snapshot.revision??0,action},
          removing ? "Board deleted" : "Board duplicated");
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
      {removing && <p>All groups, items, archived rows and conversations on this board will be permanently deleted.
        Enter <strong>{snapshot!.name}</strong> to confirm.</p>}
      <label>Board Name<input autoFocus required value={name} maxLength={180} onChange={e=>setName(e.target.value)}/></label>
      {(operation==="new" || operation==="duplicate") &&
        <p>Workspace members with Board access can view and edit items on this board.</p>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button disabled={busy || !name.trim() || (removing && name!==snapshot!.name)}
          className={removing ? styles.danger : "bd-primary"}>{submit}</button>
      </footer>
    </form>
  </Modal>;
}

const collapsedKey = "castle-board-list-collapsed";

export default function StandaloneBoards({section,boardUpdates}: {
  section?: string; boardUpdates?: {boardId:string; rowId:string; updateId?:string};
}) {
  const {workspace, employee} = useCastle();
  const boards = visibleStandaloneBoards(workspace, employee) ?? [];
  const selectedKey = "castle-last-board-" + employee.id;
  const [last, setLast] = useState(() => {
    try { return localStorage.getItem(selectedKey); } catch { return null; }
  });
  const board = boards.find(b => b.id === (section || last)) ?? boards[0];
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(collapsedKey) === "true"; } catch { return false; }
  });
  const [dialog, setDialog] = useState<"import" | Operation | "boards" | "automations">();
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
  const automate = manage && hasPage(employee, "work");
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
            <button className="bd-delete" onClick={() => {dismiss(); setDialog("delete");}}><Trash2 size={15}/>Delete Board</button>
          </>}
        </Menu>}
        {board && <div className={styles.actions}>
          {automate && <button className="bd-tool" aria-label="Automate" title="Automate" aria-haspopup="dialog"
            onClick={() => setDialog("automations")}><Icon icon={faRobot}/><span>Automate</span></button>}
          <button className="bd-tool" aria-label="Import" title="Import" onClick={openImport}><FileUp size={16}/><span>Import</span></button>
        </div>}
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
    {dialog === "automations" && board && automate && <StandaloneAutomations key={board.id} board={board} onClose={close}/>}
    {dialog && dialog !== "import" && dialog !== "boards" && dialog !== "automations" && (dialog==="new" || manage) &&
      <BoardDialog operation={dialog} board={board} close={close} select={navigate}/>}
  </div>;
}
