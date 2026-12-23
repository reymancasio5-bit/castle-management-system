"use client";

import { fullPage } from "@/lib/page-access";

import { useState } from "react";
import {
  ChevronDown, ChevronsLeft, ChevronsRight, Columns3, FileUp, FolderOpen, LockKeyhole,
  PanelLeft, Plus, Search, Table2, Users,
} from "lucide-react";
import { faEllipsis } from "@fortawesome/free-solid-svg-icons";
import { visibleStandaloneBoards } from "@/lib/board-import";
import type { StandaloneBoard } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { ImportCsv } from "./import-csv";
import { Menu, Modal, NamePrompt } from "./ui";
import { StandaloneTable } from "./standalone-table";
import "./board.css";
import styles from "./standalone-board.module.css";

function BoardList({boards, selected, onSelect, onImport}: {
  boards: StandaloneBoard[]; selected?: string; onSelect: (id: string) => void; onImport: () => void;
}) {
  const [search, setSearch] = useState("");
  const matching = boards.filter(b => b.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <>
    <label className={styles.find}><Search size={16}/>
      <input type="search" aria-label="Find a board" placeholder="Find a board" value={search} onChange={e => setSearch(e.target.value)}/>
    </label>
    <div className={styles.section}><strong>Content</strong>
      <button className="bd-tool" aria-label="Import another board" title="Import a board" onClick={onImport}><Plus size={17}/></button>
    </div>
    <nav aria-label="Boards" className={styles.list}>
      {[true, false].map(shared => {
        const group = matching.filter(b => b.shared === shared);
        if (!group.length) return null;
        return <details open key={String(shared)}>
          <summary><ChevronDown size={14}/>{shared ? <FolderOpen size={16}/> : <LockKeyhole size={15}/>}
            {shared ? "Workspace boards" : "Private boards"}</summary>
          {group.map(board => <a key={board.id} title={board.name} href={"#castle/board/" + board.id}
            aria-current={board.id === selected ? "page" : undefined} onClick={() => onSelect(board.id)}>
            <Columns3 size={15}/><span>{board.name}</span>
          </a>)}
        </details>;
      })}
      {!matching.length && <p>{boards.length ? "No matching boards" : "No boards yet"}</p>}
    </nav>
  </>;
}

const collapsedKey = "castle-board-list-collapsed";

export default function StandaloneBoards({section}: {section?: string}) {
  const {workspace, employee, mutate} = useCastle();
  const boards = visibleStandaloneBoards(workspace, employee) ?? [];
  const selectedKey = "castle-last-board-" + employee.id;
  const [last, setLast] = useState(() => {
    try { return localStorage.getItem(selectedKey); } catch { return null; }
  });
  const board = boards.find(b => b.id === (section || last)) ?? boards[0];
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(collapsedKey) === "true"; } catch { return false; }
  });
  const [dialog, setDialog] = useState<"import" | "rename" | "boards">();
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
  const list = <BoardList boards={boards} selected={board?.id} onImport={openImport} onSelect={id => {remember(id); close();}}/>;
  const canRename = board && (board.ownerId === employee.id || fullPage(employee, "board"));
  return <div className={"bd-theme " + styles.layout}>
    {!collapsed && <aside className={styles.sidebar}>
      <div className={styles.section}><h2>Boards</h2>
        <button className="bd-tool" title="Hide board list" aria-label="Hide board list" onClick={toggle}><ChevronsLeft size={18}/></button>
      </div>
      {list}
    </aside>}
    <div className={styles.main}>
      <header className={styles.heading}>
        {collapsed && <button className={"bd-tool " + styles.desktop} title="Show board list" aria-label="Show board list" onClick={toggle}>
          <ChevronsRight size={18}/>
        </button>}
        <button className={"bd-tool " + styles.mobile} aria-label="Show boards" onClick={() => setDialog("boards")}><PanelLeft size={18}/></button>
        <h1 title={board?.name}>{board?.name ?? "Board"}</h1>
        {board && canRename && <Menu compact label="Board options" icon={faEllipsis}>{dismiss =>
          <button onClick={() => {dismiss(); setDialog("rename");}}>Rename board</button>}
        </Menu>}
        {board && <button className={"bd-tool " + styles.import} onClick={openImport}><FileUp size={16}/>Import</button>}
      </header>
      {board ? <>
        <div className={styles.view}><strong><Table2 size={15}/>Main table</strong>
          <span>{board.rows.length} {board.rows.length === 1 ? "item" : "items"}</span>
          <span className={styles.access} title={board.shared ? "All workspace members can edit" : "Only the owner and administrators can access this board"}>
            {board.shared ? <><Users size={14}/>Workspace</> : <><LockKeyhole size={14}/>Private</>}
          </span>
        </div>
        <StandaloneTable board={board} key={board.id}/>
      </> : <section className={styles.empty}>
        <Table2 size={42} strokeWidth={1.4}/>
        <h2>Import your first board</h2>
        <p>Choose an Excel workbook or CSV from monday.com, Plaky or another spreadsheet. Review the groups and columns before saving.</p>
        <button className="bd-primary bd-tool" onClick={openImport}><FileUp size={16}/>Import</button>
      </section>}
    </div>
    {dialog === "boards" && <Modal title="Boards" onClose={close}><div className={styles.picker}>{list}</div></Modal>}
    {dialog === "import" && <ImportCsv onClose={close} onImported={({id}) => {
      remember(id);
      window.location.hash = "castle/board/" + id;
      close();
    }}/>}
    {dialog === "rename" && canRename && <NamePrompt title="Rename board" label="Board name" initial={board.name} onClose={close}
      onSave={name => {void mutate({type:"renameBoard", boardId:board.id, name}).then(close).catch(() => {});}}/>}
  </div>;
}
