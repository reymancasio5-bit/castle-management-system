"use client";

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from "react";
import { Archive, ArrowDown, ArrowUp, CalendarDays, ChevronDown, ChevronRight, Columns3, CornerDownRight, Copy,
  Download, Ellipsis, GripVertical, Kanban, MessageCircle, MoveRight, Pencil, Plus,
  Search, Table2, Trash2, Users } from "lucide-react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faArrowDownShortWide, faArrowRight, faBoxArchive, faClone, faEllipsis, faEyeSlash,
  faFileArrowDown, faFilter, faLayerGroup, faTableColumns, faTrash, faXmark } from "@fortawesome/free-solid-svg-icons";
import { canManage } from "@/lib/board-import";
import type { BoardAction, BoardColumn, StandaloneBoard, StandaloneRow } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { updatesHash } from "../work/update-data";
import { csvFromRows } from "../operations/metrics";
import { CustomCell } from "./custom-cell";
import { readList } from "./column-values";
import { Summary } from "./cells";
import { columnSlots, groupLayout, inView, rowHeight, rowSlots, useBoardWindow, type Slot } from "./board-window";
import { accents, labelColor, type BoardRow } from "./types";
import { GroupActions, Menu } from "./ui";
import { ItemDialog, PeopleList, type BatchKind, type ItemPanel } from "./board-item-editor";
import { StructureEditor, type StructurePanel } from "./structure-editor";
import { ImportedViews } from "./imported-views";
import { SavedBoardViews, type BoardPreferences } from "./saved-board-views";
import styles from "./standalone-board.module.css";

type Item = BoardRow & Pick<StandaloneRow, "groupId" | "updates" | "parentId">;
type Group = {id: string; name: string; color: string; rows: Item[]};
type Order = {column: string; desc: boolean};
const ColumnSummary = memo(Summary);

function display(row: Item, column: BoardColumn) {
  const value = row.values[column.id] ?? "";
  if (column.type === "tags") return readList(value).join(", ");
  if (column.type === "link") return readList(value)[0] ?? "";
  return value;
}

function groupItems(board: StandaloneBoard, rows: Item[], by: string, keepEmpty:boolean) {
  const groups = new Map<string, Group>();
  const field = board.columns.find(c => c.id === by);
  if (by === "source") {
    for (const group of board.groups) groups.set(group.id, {...group, rows:[]});
  }
  for (const row of rows) {
    const key = field ? display(row, field) : by === "source" ? row.groupId ?? "" : "";
    let group = groups.get(key);
    if (!group) {
      const name = field ? key || "Empty" : by === "source" && board.groups.length ? "Ungrouped" : "All items";
      const color = field?.type === "label" ? labelColor(field, key) : accents[groups.size % accents.length];
      group = {id:key, name, color, rows:[]};
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  if (keepEmpty && by === "source" && !groups.size) groups.set("",{id:"",name:"All Items",color:accents[0],rows:[]});
  return [...groups.values()].filter(group => keepEmpty || group.rows.length);
}

function exportCsv(board: StandaloneBoard, rows: Item[], columns: BoardColumn[]) {
  const groups = new Map(board.groups.map(group => [group.id, group.name]));
  const csv = csvFromRows([
    ["Group", ...columns.map(c => c.name)],
    ...rows.map(row => [groups.get(row.groupId ?? "") ?? "", ...columns.map(c => display(row, c))]),
  ]);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], {type:"text/csv;charset=utf-8"}));
  link.download = board.name + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function PeopleNames({label, value, onChange}: {label: string; value: string; onChange: (value:string) => void}) {
  const names = value.split(/[,，;；]/).map(s => s.trim()).filter(Boolean);
  return <div className={styles.people}>
    {names.slice(0, 2).map((name, index) => {
      const words = name.split(/\s+/u);
      const initials = words.length > 1 ? Array.from(words[0])[0] + Array.from(words.at(-1)!)[0] :
        Array.from(name).slice(0, /\p{Script=Han}/u.test(name) ? 2 : 1).join("");
      const hue = Array.from(name).reduce((sum, c) => sum * 31 % 360 + c.codePointAt(0)!, 0) % 360;
      return <span key={index} aria-hidden style={{backgroundColor:"hsl(" + hue + " 54% 38%)", color:"white"}}>
        {initials.toLocaleUpperCase()}
      </span>;
    })}
    {names.length > 2 && <span aria-hidden>+{names.length-2}</span>}
    <input aria-label={label} list="board-people" title={value} key={value} defaultValue={value} maxLength={32000}
      onBlur={e => {if (e.target.value !== value) onChange(e.target.value);}}
      onKeyDown={e => {
        if (e.key === "Escape") e.currentTarget.value = value;
        if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
      }}/>
  </div>;
}


const modes = [
  {id:"table",label:"Main Table", icon:Table2}, {id:"kanban",label:"Kanban",icon:Kanban},
  {id:"calendar",label:"Calendar",icon:CalendarDays},
] as const;
type ViewMode = typeof modes[number]["id"];
type FilterMode = BoardPreferences["filterMode"];

function readView(key:string):ViewMode {
  try {
    const stored = localStorage.getItem(key);
    return modes.find(mode=>mode.id===stored)?.id ?? "table";
  } catch { return "table"; }
}

function useViewColumn(key:string, options:BoardColumn[], type:"date"|"label") {
  const [choice,setChoice]=useState(()=>{
    try { return localStorage.getItem(key) ?? undefined; } catch { return undefined; }
  });
  const field=type==="label" && choice==="" ? "" : options.find(c=>c.type===type && c.id===choice)?.id ??
    options.find(c=>c.type===type)?.id;
  function choose(id?:string) {
    setChoice(id);
    try {
      if(id===undefined) localStorage.removeItem(key);
      else localStorage.setItem(key,id);
    } catch { /* Session only. */ }
  }
  return {field,choose};
}

export function StandaloneTable({board}: {board:StandaloneBoard}) {
  const {mutate,employee} = useCastle();
  const manage = canManage(board,employee);
  const pref = "castle.board.view."+employee.id+"."+board.id;
  const [mode,setMode] = useState<ViewMode>(()=>readView(pref));
  const lane = useViewColumn(pref+".kanban",board.columns,"label");
  const date = useViewColumn(pref+".calendar",board.columns,"date");
  const viewColumn = mode==="kanban" ? lane : mode==="calendar" ? date : undefined;
  const [search, setSearch] = useState("");
  const [field, setField] = useState(board.columns[0].id);
  const [filter, setFilter] = useState("");
  const [filterMode,setFilterMode] = useState<FilterMode>("contains");
  const [orderBy, setSort] = useState<Order>();
  const sort = orderBy && board.columns.some(c=>c.id===orderBy.column) ? orderBy : undefined;
  const [grouping, setBy] = useState("source");
  const [hidden, setHidden] = useState<string[]>([]);
  const by = grouping==="none" || board.columns.some(c=>c.id===grouping) ? grouping : "source";
  const query = search.trim().toLocaleLowerCase();
  const match = filter.trim().toLocaleLowerCase();
  const [selected, setSelected] = useState(new Set<string>());
  const [panel,setPanel] = useState<ItemPanel>();
  const [structure,setStructure] = useState<StructurePanel>();
  const [failed, setFailed] = useState({key:"", attempt:0});
  const filterColumn = board.columns.find(c=>c.id===field);
  const filtering = !!filterColumn && (!!match || filterMode==="empty" || filterMode==="notEmpty");
  const activeRows = useMemo(()=>board.rows.filter(r=>!r.archived),[board.rows]);
  const rows = useMemo(() => activeRows.map(({id, cells, groupId, updates, parentId}): Item => ({
    id, name:cells.name, values:cells, groupId, updates, parentId, editable:true, createdAt:"", updatedAt:"",
  })), [activeRows]);
  const searching = !!query;
  const index = useMemo(() => searching
    ? rows.map(row => Object.values(row.values).join("\u0000").toLocaleLowerCase())
    : undefined, [rows, searching]);
  const groups = useMemo(() => {
    const filtered = rows.filter((row, i) => {
      if (index && !index[i].includes(query)) return false;
      if (!filtering || !filterColumn) return true;
      const value = display(row,filterColumn).toLocaleLowerCase();
      switch(filterMode) {
        case "exact":return value===match;
        case "excludes":return !value.includes(match);
        case "empty":return !value.trim();
        case "notEmpty":return !!value.trim();
        default:return value.includes(match);
      }
    });
    const order = board.columns.find(c => c.id === sort?.column);
    if (order) {
      const collator = new Intl.Collator(undefined, {numeric:true, sensitivity:"base"});
      filtered.sort((a,b) => {
        const left = display(a, order), right = display(b, order);
        const delta = order.type === "numbers" ? Number(left) - Number(right) : collator.compare(left, right);
        return sort?.desc ? -delta : delta;
      });
    }
    return groupItems(board,filtered,by,!query && !filtering);
  }, [rows,board,index,query,filterColumn,filtering,filterMode,match,sort,by]);
  const columns = useMemo(() => board.columns.filter(c => !hidden.includes(c.id)), [board.columns, hidden]);
  const matching = useMemo(() => groups.flatMap(group => group.rows), [groups]);
  const viewRows = useMemo(() => {
    if (mode==="table") return [];
    const byId = new Map(activeRows.map(r=>[r.id,r]));
    return matching.map(r=>byId.get(r.id)!);
  },[mode,activeRows,matching]);
  const chosen = matching.filter(row => selected.has(row.id));
  const options = board.columns.map(c => <option value={c.id} key={c.id}>{c.name}</option>);
  const clearSelection = () => setSelected(new Set());
  const clearFilter = () => {setFilter("");setFilterMode("contains");};
  function check(items: Item[], checked: boolean) {
    const next = new Set(selected);
    for (const item of items) {
      if (checked) next.add(item.id);
      else next.delete(item.id);
    }
    setSelected(next);
  }
  function changeView(view:ViewMode) {
    clearSelection();
    setMode(view);
    try { localStorage.setItem(pref,view); } catch { /* Session only. */ }
  }
  function applyView(view?:BoardPreferences) {
    const keys = new Set(board.columns.map(c=>c.id));
    const canFilter = view && keys.has(view.field);
    setSearch(view?.search ?? "");
    setField(canFilter ? view.field : "name");
    setFilter(canFilter ? view.filter : "");
    setFilterMode(canFilter ? view.filterMode : "contains");
    setSort(view?.sort && keys.has(view.sort.column) ? view.sort : undefined);
    setBy(view?.grouping ?? "source");
    setHidden(view?.hidden.filter(id=>id!=="name" && keys.has(id)) ?? []);
    if(!view || view.mode==="kanban") lane.choose(view?.viewColumn);
    if(!view || view.mode==="calendar") date.choose(view?.viewColumn);
    changeView(view?.mode ?? "table");
  }
  function add(groupId?:string,defaults?:Record<string,string>) {
    setPanel({kind:"item",groupId,defaults});
  }
  function openUpdates(rowId:string) {
    window.location.hash=updatesHash("standalone",rowId,undefined,board.id);
  }
  function change(action:BoardAction) {
    // Dropping onto the next column or group should visibly swap the two.
    // Use the underlying order so hidden columns retain their position.
    if (action.kind==="moveColumn" || action.kind==="moveGroup") {
      const keys = action.kind==="moveColumn" ? board.columns : board.groups;
      const id = action.kind==="moveColumn" ? action.columnId : action.groupId;
      const target = action.beforeId;
      const to = keys.findIndex(entry=>entry.id===target);
      if (to>keys.findIndex(entry=>entry.id===id)) action={...action,beforeId:keys[to+1]?.id};
    }
    void mutate({type:"changeBoard",boardId:board.id,revision:board.revision??0,action})
      .then(clearSelection).catch(()=>{});
  }
  function batch(operation:BatchKind, ids=chosen.map(r=>r.id)) {
    setPanel({kind:"batch",operation,ids});
  }
  const renderCell = useCallback((row: Item, column: BoardColumn) => {
    const key = row.id + ":" + column.id;
    const revision = failed.key === key ? failed.attempt : 0;
    const value = row.values[column.id] ?? "";
    function onChange(text: string) {
      void mutate({type:"editBoardItem", boardId:board.id, rowId:row.id, columnId:column.id, value:text, expectedValue:value}).catch(() => {
        // Remount the uncontrolled input with the last saved value on rejected edits.
        setFailed(prev => ({key, attempt:prev.attempt + 1}));
      });
    }
    if (column.type === "person-name") {
      return <PeopleNames label={column.name} key={revision} value={value} onChange={onChange}/>;
    }
    return <CustomCell column={column} key={revision} columns={board.columns} row={row} rows={rows}
      related={[]} value={value} readOnly={false} onChange={onChange}/>;
  }, [board.id, board.columns, rows, failed, mutate]);
  return <>
    <div className={styles.view}>
      {modes.map(({id,label,icon:Icon})=><button key={id} aria-pressed={mode===id} onClick={()=>changeView(id)}>
        <Icon size={15}/>{label}
      </button>)}
      <SavedBoardViews storageKey={pref+".saved"} current={{mode,field,filter,filterMode,search,sort,grouping:by,hidden,viewColumn:viewColumn?.field}}
        apply={applyView}/>
      <span className={styles.count}>{matching.length!==activeRows.length && matching.length+" / "}{activeRows.length} {activeRows.length===1 ? "item":"items"}</span>
      <span className={styles.access} title="Workspace members with Board access can view and edit items">
        <Users size={14}/>Workspace
      </span>
    </div>
    <PeopleList id="board-people"/>
    <div className={styles.tools}>
      {manage ? <>
        <GroupActions groupCount={board.groups.length} onGroup={()=>setStructure({kind:"addGroup"})}
          item="Item" onItem={()=>add(board.groups[0]?.id)}/>
        <button className="bd-tool" onClick={()=>setStructure({kind:"addColumn"})}><Columns3 size={15}/>Add Column</button>
      </> : <button className="bd-primary" onClick={()=>add(board.groups[0]?.id)}><Plus size={15}/>New Item</button>}
      <label className="bd-search"><Search size={15}/><input type="search" aria-label="Search items" placeholder="Search"
        value={search} onChange={e => {clearSelection();setSearch(e.target.value);}}/></label>
      <Menu label="Filter" icon={faFilter} active={filtering}>{close => <div className={styles.settings}>
        <label>Column<select value={filterColumn?.id ?? "name"} onChange={e => {clearSelection();setField(e.target.value); clearFilter();}}>{options}</select></label>
        <label>Condition<select value={filterMode} onChange={e=>{clearSelection();setFilterMode(e.target.value as FilterMode);setFilter("");}}>
          <option value="contains">Contains</option><option value="exact">Is</option><option value="excludes">Does Not Contain</option>
          <option value="empty">Is Empty</option><option value="notEmpty">Is Not Empty</option>
        </select></label>
        {filterMode!=="empty" && filterMode!=="notEmpty" && <label>{filterMode==="contains"?"Contains":"Value"}
          <input value={filter} list="board-filter-options" onChange={e=>{clearSelection();setFilter(e.target.value);}}/>
          <datalist id="board-filter-options">{filterColumn?.options?.map(value=><option key={value} value={value}/>)}</datalist>
        </label>}
        <button onClick={() => {clearFilter(); close();}}>Clear Filter</button>
      </div>}</Menu>
      <Menu label="Sort" icon={faArrowDownShortWide} active={!!sort}>{() => <div className={styles.settings}>
        <label>Sort By<select value={sort?.column ?? ""} onChange={e => setSort(e.target.value ? {column:e.target.value, desc:false} : undefined)}>
          <option value="">Original Order</option>{options}
        </select></label>
        {sort && <label>Direction<select value={sort.desc ? "desc" : "asc"} onChange={e => setSort({...sort, desc:e.target.value === "desc"})}>
          <option value="asc">Ascending</option><option value="desc">Descending</option>
        </select></label>}
      </div>}</Menu>
      <Menu label="Hide" icon={faEyeSlash} active={columns.length!==board.columns.length}>{() => <>
        <button onClick={() => setHidden([])}>Show All Columns</button>
        {board.columns.slice(1).map(c => <label key={c.id} className="bd-check">
          <input type="checkbox" checked={!hidden.includes(c.id)} onChange={e =>
            setHidden(e.target.checked ? hidden.filter(id => id !== c.id) : [...hidden, c.id])}/>{c.name}
        </label>)}
      </>}</Menu>
      {mode==="table" && <Menu label="Group By" icon={faLayerGroup} active={by !== "source"}>{close => <div className={styles.settings}>
        <label>Group Items By<select value={by} onChange={e => {setBy(e.target.value); close();}}>
          <option value="source">Original Groups</option><option value="none">No Grouping</option>{options}
        </select></label>
      </div>}</Menu>}
      <button className="bd-tool" onClick={()=>setPanel({kind:"archived"})}><Archive size={15}/>Archived Items{activeRows.length!==board.rows.length ? " ("+(board.rows.length-activeRows.length)+")" : ""}</button>
      <button className="bd-tool" disabled={!matching.length}
        title={chosen.length ? "Export Selected Items To CSV" : "Export Visible Columns To CSV"}
        aria-label={chosen.length ? "Export selected (" + chosen.length + ")" : "Export CSV"}
        onClick={() => exportCsv(board, chosen.length ? chosen : matching, columns)}>
        <Download size={15}/>Export CSV
      </button>
    </div>
    {!!chosen.length && <div className="bd-bulk" role="group" aria-label="Selected items">
      <strong aria-live="polite" aria-atomic="true">
        <span>{chosen.length}</span> {chosen.length===1 ? "item" : "items"} selected
      </strong>
      <div className="bd-bulk-actions">
        <button aria-haspopup="dialog" onClick={()=>batch("duplicateItems")}><Icon icon={faClone}/>Duplicate</button>
        <button title="Export Selected Items To CSV" onClick={()=>exportCsv(board,chosen,columns)}><Icon icon={faFileArrowDown}/>Export</button>
        <button aria-haspopup="dialog" onClick={()=>batch("archiveItems")}><Icon icon={faBoxArchive}/>Archive</button>
        <button aria-haspopup="dialog" disabled={board.columns.length<2} onClick={()=>batch("setCells")}><Icon icon={faTableColumns}/>Change</button>
        <button aria-haspopup="dialog" onClick={()=>batch("moveItems")}><Icon icon={faArrowRight}/>Move To</button>
        <button className="bd-delete" aria-haspopup="dialog" onClick={()=>batch("deleteItems")}><Icon icon={faTrash}/>Delete</button>
      </div>
      <button aria-label="Clear selection" title="Clear Selection" onClick={clearSelection}><Icon icon={faXmark}/></button>
    </div>}
    {mode==="table" ? <BoardTables key={by} groups={groups} columns={columns} sort={sort} onSort={setSort}
      windowed={activeRows.length * board.columns.length > 800 || board.columns.length > 40 || groups.length > 30}
      query={query} filter={match+filterMode} field={field} clear={() => {clearFilter(); setSearch("");}}
      selected={selected} check={check} onItem={setPanel} onUpdates={openUpdates} change={change}
      onStructure={manage ? setStructure : undefined} canDrag={by==="source" && !sort && !filtering && !searching}
      onAdd={by === "source" ? add : undefined} renderCell={renderCell}/> :
      <ImportedViews board={board} view={mode} rows={viewRows} columns={columns}
        preferred={viewColumn?.field} choose={mode==="kanban" ? lane.choose : date.choose}
        onOpen={rowId=>setPanel({kind:"item",rowId})} onUpdates={openUpdates} onAdd={add}/>}
    {panel && <ItemDialog board={board} panel={panel} close={()=>{setPanel(undefined);if(panel.kind==="batch")clearSelection();}}/>}
    {structure && <StructureEditor board={board} panel={structure} onClose={()=>setStructure(undefined)}
      onGroupAdded={()=>{
        // The filtered table hides empty groups. Reveal the new one only after saving.
        clearFilter();
        setSearch("");
        setBy("source");
        changeView("table");
      }}/>}
  </>;
}

type TableProps = {
  columns: BoardColumn[]; sort?: Order; onSort: (order?: Order) => void;
  selected: Set<string>; check: (rows: Item[], checked: boolean) => void;
  onItem: (item:ItemPanel)=>void; onUpdates: (rowId:string)=>void; onStructure?: (panel:StructurePanel)=>void;
  change:(action:BoardAction)=>void; canDrag:boolean;
  onAdd?: (id:string) => void;
  renderCell: (row: Item, column: BoardColumn) => React.ReactNode;
};

type Drag = {kind:"row";id:string}|{kind:"column";id:string}|{kind:"group";id:string};
function tree(rows:Item[], folded:Set<string>, counts:Map<string,number>) {
  const present = new Set(rows.map(row=>row.id));
  const children = new Map<string,Item[]>();
  const roots:Item[] = [];
  for (const row of rows) {
    if (!row.parentId || !present.has(row.parentId)) roots.push(row);
    else {
      if (!children.has(row.parentId)) children.set(row.parentId,[]);
      children.get(row.parentId)!.push(row);
    }
  }
  if (!children.size) return rows;
  for (const [id,items] of children) counts.set(id,items.length);
  return roots.flatMap(row=>folded.has(row.id) ? row : [row,...(children.get(row.id)??[])]);
}
function BoardTables({groups, windowed, query, filter, field, clear, ...props}: TableProps & {
  groups:Group[]; windowed:boolean; query:string; filter:string; field:string; clear:()=>void;
}) {
  const {ref, view} = useBoardWindow(windowed);
  const add = !!props.onAdd;
  const dragRef = useRef<Drag|null>(null);
  const [folded,setFolded] = useState(new Set<string>());
  const {counts,sections} = useMemo(()=>{
    const counts = new Map<string,number>();
    const sections = add && groups.some(g=>g.rows.some(r=>r.parentId))
      ? groups.map(g=>({...g,rows:tree(g.rows,folded,counts)})) : groups;
    return {counts,sections};
  },[groups,folded,add]);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const fields = useMemo(() => props.columns.slice(1), [props.columns]);
  const {left, width, column} = view ?? {};
  const slots = useMemo(() => columnSlots(fields, left, width, column),
    [fields, left, width, column]);

  const layout = useMemo(() => groupLayout(sections, collapsed, add, !!fields.length), [sections, collapsed, add, fields.length]);
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [ref, query, filter, field, props.sort]);
  function toggle(id:string) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  return <div className={"bd-scroll " + styles.scroll} ref={ref} tabIndex={0}
    style={{"--primary-width":props.columns[0].width+"px"} as CSSProperties}
    onDragEnd={()=>{dragRef.current=null;}} aria-label="Board table" role="region">
    {!groups.length && <div className={styles.none}>No Matching Items
      <button className="bd-tool" onClick={clear}>Clear Search And Filter</button>
    </div>}
    <div className={view ? styles.window : undefined}
      style={view ? {height:layout.height, "--row-size":rowHeight + "px"} as CSSProperties : undefined}>
      {layout.sections.filter(section => inView(section,view)).map(({group, top, closed}) =>
        <TableGroup {...props} key={group.id} group={group} fields={fields} slots={slots}
          dragRef={dragRef} counts={counts} folded={folded} toggleChildren={id=>setFolded(prev=>{
            const next=new Set(prev);if(!next.delete(id))next.add(id);return next;
          })} top={top} view={view} collapsed={closed} toggle={toggle}/>)}
    </div>
  </div>;
}

const ItemCells = memo(function ItemCells({row, slots, renderCell}: {
  row:Item; slots:Slot<BoardColumn>[]; renderCell:TableProps["renderCell"];
}) {
  return slots.map(slot => "gap" in slot
    ? <td aria-hidden key={"gap-"+slot.index} colSpan={slot.gap}/>
    : <td data-field={slot.item.id} key={slot.item.id}>{renderCell(row,slot.item)}</td>);
});

function TableGroup({group, columns, sort, onSort, selected, check, onItem, onUpdates, onStructure, onAdd, renderCell,
  fields, slots, top, view, collapsed, toggle, dragRef, change, canDrag, folded, counts, toggleChildren}: TableProps & {
  group:Group; fields:BoardColumn[]; slots:Slot<BoardColumn>[]; top:number;
  view:ReturnType<typeof useBoardWindow>["view"]; collapsed:boolean; toggle:(id:string)=>void;
  dragRef:{current:Drag|null}; counts:Map<string,number>; folded:Set<string>; toggleChildren:(id:string)=>void;
}) {
  const [limit, setLimit] = useState(40);
  const {rows} = group;
  const count = useMemo(() => rows.filter(r => selected.has(r.id)).length, [rows, selected]);
  const width = fields.reduce((sum,c) => sum + c.width, 0);
  const visible = rowSlots(view ? rows : rows.slice(0,limit), top, view);
  function start(e:DragEvent, source:Drag) {
    dragRef.current=source;
    e.dataTransfer.effectAllowed="move";
    e.dataTransfer.setData("application/x-castle-item",source.id);
  }
  function over(e:DragEvent,kind:Drag["kind"]) {
    if(dragRef.current?.kind!==kind) return;
    e.preventDefault();e.stopPropagation();
    e.currentTarget.setAttribute("data-drop","true");
  }
  function leave(e:DragEvent) {
    e.currentTarget.removeAttribute("data-drop");
  }
  function drop(e:DragEvent,kind:Drag["kind"],beforeId?:string) {
    leave(e);
    const source = dragRef.current;
    if(!source || source.kind!==kind) return;
    e.preventDefault();e.stopPropagation();dragRef.current=null;
    if(source.id===beforeId) return;
    if(kind==="row" && canDrag) {
      const to = rows.findIndex(row=>row.id===beforeId);
      const from = rows.findIndex(row=>row.id===source.id);
      if(from>=0 && to>from) beforeId=rows.slice(to+1).find(row=>!row.parentId)?.id;
      change({kind:"moveItems",rowIds:[source.id],groupId:group.id||undefined,beforeId});
    } else if (kind==="group" && onStructure) {
      change({kind:"moveGroup",groupId:source.id,beforeId});
    } else if (kind==="column" && onStructure) {
      change({kind:"moveColumn",columnId:source.id,beforeId});
    }
  }
  function resize(e:PointerEvent<HTMLSpanElement>,column:BoardColumn) {
    if(e.button!==0)return;
    e.preventDefault();e.stopPropagation();
    const handle=e.currentTarget;
    const origin=e.clientX;
    let width=column.width;
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove=event=>{
      width=Math.max(column.id==="name"?150:70,Math.min(1600,Math.round(column.width+event.clientX-origin)));
      handle.style.transform="translateX("+(width-column.width)+"px)";
      handle.dataset.size=width+" px";
    };
    function clean() {
      handle.style.transform="";
      delete handle.dataset.size;
      handle.onpointermove=handle.onpointerup=handle.onpointercancel=null;
    }
    handle.onpointercancel=clean;
    handle.onpointerup=()=>{
      clean();
      if (width!==column.width) change({kind:"updateColumn",column:{...column,width}});
    };
  }
  const manageGroup = !!(onStructure && onAdd && group.id);
  return <section data-group={group.id} className={"bd-group " + styles.group}
    onDragOver={e=>over(e,"row")} onDragLeave={leave} onDrop={e=>drop(e,"row")}
    style={{"--group":group.color, "--fields":width + "px", top:view ? top : undefined} as CSSProperties}>
    <div className="bd-grouphead" draggable={manageGroup} onDragStart={e=>start(e,{kind:"group",id:group.id})}
      onDragOver={e=>manageGroup && over(e,"group")} onDragLeave={leave}
      onDrop={e=>manageGroup && drop(e,"group",group.id)}>
      <button aria-expanded={!collapsed} onClick={() => toggle(group.id)} title={group.name}>
        {collapsed ? <ChevronRight size={16}/> : <ChevronDown size={16}/>}<span>{group.name}</span>
      </button>
      <small>{rows.length} {rows.length === 1 ? "item" : "items"}</small>
      {manageGroup && <button className="bd-tool" title="Group Settings" aria-label={"Settings for group "+group.name}
        onClick={()=>onStructure?.({kind:"group",id:group.id})}><Ellipsis size={17}/></button>}
    </div>
    {!collapsed && <table aria-label={group.name} aria-rowcount={rows.length + 1 + Number(!!onAdd) + Number(!!fields.length)}>
      <colgroup><col className={styles.mark}/><col className={styles.name}/>
        {fields.map(c => <col key={c.id} style={{width:c.width}}/>)}
      </colgroup>
      <thead><tr>
        <th className="bd-marker"><input type="checkbox" aria-label={"Select " + group.name} disabled={!rows.length}
          checked={!!rows.length && count === rows.length} ref={el => {if (el) el.indeterminate = count > 0 && count < rows.length;}}
          onChange={e => check(rows, e.target.checked)}/></th>
        {[{item:columns[0],index:-1}, ...slots].map(slot => {
          if ("gap" in slot) return <th aria-hidden key={"gap-"+slot.index} colSpan={slot.gap}/>;
          const c = slot.item;
          const active = sort?.column === c.id;
          const draggable=!!onStructure && c.id!=="name";
          return <th data-field={c.id} key={c.id} scope="col" aria-sort={active ? sort.desc ? "descending" : "ascending" : "none"}
            draggable={draggable} onDragStart={e=>start(e,{kind:"column",id:c.id})}
            onDragOver={e=>draggable && over(e,"column")} onDragLeave={leave}
            onDrop={e=>draggable && drop(e,"column",c.id)}>
            <div className={styles.columnHead}>
              <button title={"Sort by " + c.name} onClick={() => onSort(active && sort.desc ? undefined : {column:c.id, desc:active})}>
                {c.name}{active && (sort.desc ? <ArrowDown size={13}/> : <ArrowUp size={13}/>)}
              </button>
              {onStructure && <>
                <button aria-label={"Settings for column "+c.name} title="Column Settings" className={styles.configure}
                  onClick={()=>onStructure({kind:"column",id:c.id})}><Ellipsis size={15}/></button>
                <span className={styles.resize} title={"Resize "+c.name} onPointerDown={e=>resize(e,c)}/>
              </>}
            </div>
          </th>;
        })}
      </tr></thead>
      <tbody>
        {visible.map(slot => {
          if ("gap" in slot) return <tr key={"gap-"+slot.index} aria-hidden>
            <td colSpan={columns.length+1} className={styles.spacer} style={{height:slot.gap * rowHeight}}/>
          </tr>;
          const row = slot.item;
          const rowActions=(op:BatchKind)=>onItem({kind:"batch",operation:op,ids:[row.id]});
          const nested = counts.get(row.id);
          return <tr data-item={row.id}
            onDragOver={e=>!row.parentId && over(e,"row")} onDragLeave={leave}
            onDrop={e=>!row.parentId && drop(e,"row",row.id)} aria-rowindex={slot.index+2} key={row.id} className={selected.has(row.id) ? "bd-selected" : undefined}>
            <td className="bd-marker"><input type="checkbox" aria-label={"Select " + row.name} checked={selected.has(row.id)}
              onChange={e => check([row], e.target.checked)}/></td>
            <td><div className="bd-namecell">
              {row.parentId ? <CornerDownRight size={14} className={styles.indent}/> :
                canDrag && <span draggable className={styles.drag} title="Drag to move item" onDragStart={e=>start(e,{kind:"row",id:row.id})}><GripVertical size={15}/></span>}
              {!!nested && <button className={styles.nested} aria-label={"Subitems for "+row.name}
                aria-expanded={!folded.has(row.id)} onClick={()=>toggleChildren(row.id)}>
                {folded.has(row.id) ? <ChevronRight size={13}/> : <ChevronDown size={13}/>}{nested}
              </button>}
              <button className="bd-item-name" title={row.name} onClick={() => onItem({kind:"item",rowId:row.id})}>{row.name}</button>
              <button className="bd-updates" aria-label={"Updates for " + row.name} onClick={() => onUpdates(row.id)}>
                <MessageCircle size={16}/>{!!row.updates?.length && <span>{row.updates.length}</span>}
              </button>
              <Menu compact icon={faEllipsis} label={"Actions for "+row.name}>{dismiss=>
                <div onClick={dismiss}>
                  <button onClick={()=>onItem({kind:"item",rowId:row.id})}><Pencil size={15}/>Edit Item</button>
                  {!row.parentId && <button onClick={()=>onItem({kind:"item",parentId:row.id,groupId:row.groupId})}><CornerDownRight size={15}/>Add Subitem</button>}
                  <button onClick={()=>rowActions("moveItems")}><MoveRight size={15}/>Move Item</button>
                  <button onClick={()=>rowActions("duplicateItems")}><Copy size={15}/>Duplicate Item</button>
                  <button onClick={()=>rowActions("archiveItems")}><Archive size={15}/>Archive Item</button>
                  <button className="bd-delete" onClick={()=>rowActions("deleteItems")}><Trash2 size={15}/>Delete Item</button>
                </div>}
              </Menu>
            </div></td>
            <ItemCells row={row} slots={slots} renderCell={renderCell}/>
          </tr>;
        })}
        {!view && limit < rows.length && <tr className="bd-addrow">
          <td className="bd-marker"/><td colSpan={columns.length}>
            <button className="bd-quickbtn" aria-label="Show more items" onClick={() => setLimit(limit + 40)}>
              Show more items ({rows.length - limit} remaining)
            </button>
          </td>
        </tr>}
        {onAdd && <tr className="bd-addrow">
          <td className="bd-marker"/><td colSpan={columns.length}>
            <button className="bd-quickbtn" onClick={() => onAdd(group.id)}>＋ Add Item</button>
          </td>
        </tr>}
      </tbody>
      {!!fields.length && <tfoot><tr>
        <td colSpan={2}/>{slots.map(slot => "gap" in slot
          ? <td aria-hidden key={"gap-"+slot.index} colSpan={slot.gap}/>
          : <td key={slot.item.id}><ColumnSummary column={slot.item} rows={rows}/></td>)}
      </tr></tfoot>}
    </table>}
  </section>;
}
