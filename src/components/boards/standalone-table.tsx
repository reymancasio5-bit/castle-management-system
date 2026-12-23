"use client";

import { memo, useCallback, useLayoutEffect, useMemo, useState, type CSSProperties } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, MessageCircle, Plus, Search } from "lucide-react";
import { faArrowDownShortWide, faEyeSlash, faFilter, faLayerGroup } from "@fortawesome/free-solid-svg-icons";
import type { BoardColumn, StandaloneBoard, StandaloneRow } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { csvFromRows } from "../operations/metrics";
import { CustomCell } from "./custom-cell";
import { readList } from "./column-values";
import { Summary } from "./cells";
import { columnSlots, groupLayout, inView, rowHeight, rowSlots, useBoardWindow, type Slot } from "./board-window";
import { accents, labelColor, type BoardRow } from "./types";
import { Menu, Modal } from "./ui";
import styles from "./standalone-board.module.css";

type Item = BoardRow & Pick<StandaloneRow, "groupId" | "updates">;
type Group = {id: string; name: string; color: string; rows: Item[]};
type Order = {column: string; desc: boolean};
const ColumnSummary = memo(Summary);

function display(row: Item, column: BoardColumn) {
  const value = row.values[column.id] ?? "";
  if (column.type === "tags") return readList(value).join(", ");
  if (column.type === "link") return readList(value)[0] ?? "";
  return value;
}

function groupItems(board: StandaloneBoard, rows: Item[], by: string) {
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
  return [...groups.values()].filter(group => group.rows.length);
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
    <input aria-label={label} title={value} key={value} defaultValue={value} maxLength={32000}
      onBlur={e => {if (e.target.value !== value) onChange(e.target.value);}}
      onKeyDown={e => {
        if (e.key === "Escape") e.currentTarget.value = value;
        if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
      }}/>
  </div>;
}

function ItemForm({board, initial, row, onClose}: {
  board: StandaloneBoard; initial: string; row?: Item; onClose: () => void;
}) {
  const {mutate} = useCastle();
  const [name, setName] = useState(row?.name ?? "");
  const [group, setGroup] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await mutate(row
        ? {type:"editBoardItem", boardId:board.id, rowId:row.id, columnId:"name", value:name.trim()}
        : {type:"addBoardItem", boardId:board.id, name:name.trim(), groupId:group || undefined},
      row ? "Item renamed" : "Item added");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save the item.");
      setSaving(false);
    }
  }
  return <Modal title={row ? "Rename item" : "New item"} onClose={onClose} busy={saving}>
    <form className="bd-form" onSubmit={event => {event.preventDefault(); void save();}}>
      <label>Item name<input autoFocus required maxLength={32000} value={name} onChange={e => setName(e.target.value)}/></label>
      {!row && !!board.groups.length && <label>Group
        <select value={group} onChange={e => setGroup(e.target.value)}>
          {board.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          <option value="">Ungrouped</option>
        </select>
      </label>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={saving} onClick={onClose}>Cancel</button>
        <button className="bd-primary" disabled={saving || !name.trim()}>{row ? "Save" : "Add item"}</button></footer>
    </form>
  </Modal>;
}

function ItemUpdates({row, onClose}: {row:Item; onClose:()=>void}) {
  const updates = row.updates ?? [];
  return <Modal title="Item updates" onClose={onClose}>
    <div className={styles.discussion}><strong>{row.name}</strong>
      {updates.map((update, i) => update.parentIndex === undefined && <article key={i}>
        <p>{update.body}</p>
        {updates.map((reply, j) => reply.parentIndex === i && <blockquote key={j}>{reply.body}</blockquote>)}
      </article>)}
      {!updates.length && <p>No updates were imported for this item.</p>}
    </div>
  </Modal>;
}

export function StandaloneTable({board}: {board:StandaloneBoard}) {
  const {mutate} = useCastle();
  const [search, setSearch] = useState("");
  const [field, setField] = useState(board.columns[0].id);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<Order>();
  const [by, setBy] = useState("source");
  const [hidden, setHidden] = useState<string[]>([]);
  const query = search.trim().toLocaleLowerCase();
  const match = filter.trim().toLocaleLowerCase();
  const [selected, setSelected] = useState(new Set<string>());
  const [form, setForm] = useState<{group:string; row?: Item}>();
  const [updates, setUpdates] = useState<Item>();
  const [failed, setFailed] = useState({key:"", attempt:0});
  const rows = useMemo(() => board.rows.map(({id, cells, groupId, updates}): Item => ({
    id, name:cells.name, values:cells, groupId, updates, editable:true, createdAt:"", updatedAt:"",
  })), [board.rows]);
  // Normalize once per search session. Keep the result in sync with the
  // input so a subsequent edit or export never targets stale search results.
  const searching = !!query;
  const index = useMemo(() => searching
    ? rows.map(row => Object.values(row.values).join("\u0000").toLocaleLowerCase())
    : undefined, [rows, searching]);
  const groups = useMemo(() => {
    const filterColumn = board.columns.find(c => c.id === field)!;
    const filtered = rows.filter((row, i) =>
      (!match || display(row, filterColumn).toLocaleLowerCase().includes(match)) &&
      (!index || index[i].includes(query)));
    const order = board.columns.find(c => c.id === sort?.column);
    if (order) {
      const collator = new Intl.Collator(undefined, {numeric:true, sensitivity:"base"});
      filtered.sort((a,b) => {
        const left = display(a, order), right = display(b, order);
        const delta = order.type === "numbers" ? Number(left) - Number(right) : collator.compare(left, right);
        return sort?.desc ? -delta : delta;
      });
    }
    return groupItems(board, filtered, by);
  }, [rows, board, index, query, field, match, sort, by]);
  const columns = useMemo(() => board.columns.filter(c => !hidden.includes(c.id)), [board.columns, hidden]);
  const matching = useMemo(() => groups.flatMap(group => group.rows), [groups]);
  const chosen = matching.filter(row => selected.has(row.id));
  const options = board.columns.map(c => <option value={c.id} key={c.id}>{c.name}</option>);
  function check(items: Item[], checked: boolean) {
    const next = new Set(selected);
    for (const item of items) {
      if (checked) next.add(item.id);
      else next.delete(item.id);
    }
    setSelected(next);
  }
  const renderCell = useCallback((row: Item, column: BoardColumn) => {
    const key = row.id + column.id;
    const revision = failed.key === key ? failed.attempt : 0;
    const value = row.values[column.id] ?? "";
    function onChange(text: string) {
      void mutate({type:"editBoardItem", boardId:board.id, rowId:row.id, columnId:column.id, value:text}).catch(() => {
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
    <div className={styles.tools}>
      <button className="bd-primary" onClick={() => setForm({group:board.groups[0]?.id ?? ""})}><Plus size={15}/>New item</button>
      <label className="bd-search"><Search size={15}/><input type="search" aria-label="Search items" placeholder="Search"
        value={search} onChange={e => setSearch(e.target.value)}/></label>
      <Menu label="Filter" icon={faFilter} active={!!filter}>{close => <div className={styles.settings}>
        <label>Column<select value={field} onChange={e => setField(e.target.value)}>{options}</select></label>
        <label>Contains<input value={filter} onChange={e => setFilter(e.target.value)}/></label>
        <button onClick={() => {setFilter(""); close();}}>Clear filter</button>
      </div>}</Menu>
      <Menu label="Sort" icon={faArrowDownShortWide} active={!!sort}>{() => <div className={styles.settings}>
        <label>Sort by<select value={sort?.column ?? ""} onChange={e => setSort(e.target.value ? {column:e.target.value, desc:false} : undefined)}>
          <option value="">Original order</option>{options}
        </select></label>
        {sort && <label>Direction<select value={sort.desc ? "desc" : "asc"} onChange={e => setSort({...sort, desc:e.target.value === "desc"})}>
          <option value="asc">Ascending</option><option value="desc">Descending</option>
        </select></label>}
      </div>}</Menu>
      <Menu label="Hide" icon={faEyeSlash} active={!!hidden.length}>{() => <>
        <button onClick={() => setHidden([])}>Show all columns</button>
        {board.columns.slice(1).map(c => <label key={c.id} className="bd-check">
          <input type="checkbox" checked={!hidden.includes(c.id)} onChange={e =>
            setHidden(e.target.checked ? hidden.filter(id => id !== c.id) : [...hidden, c.id])}/>{c.name}
        </label>)}
      </>}</Menu>
      <Menu label="Group by" icon={faLayerGroup} active={by !== "source"}>{close => <div className={styles.settings}>
        <label>Group items by<select value={by} onChange={e => {setBy(e.target.value); close();}}>
          <option value="source">Original groups</option><option value="none">No grouping</option>{options}
        </select></label>
      </div>}</Menu>
      <button className="bd-tool" disabled={!matching.length} title="Export visible columns to CSV"
        onClick={() => exportCsv(board, chosen.length ? chosen : matching, columns)}>
        <Download size={15}/>{chosen.length ? "Export selected (" + chosen.length + ")" : "Export CSV"}
      </button>
    </div>
    <BoardTables key={by} groups={groups} columns={columns} sort={sort} onSort={setSort}
      windowed={board.rows.length * board.columns.length > 800 || board.columns.length > 40 || groups.length > 30}
      query={query} filter={match} field={field} clear={() => {setFilter(""); setSearch("");}}
      selected={selected} check={check} onRename={row => setForm({group:"",row})} onUpdates={setUpdates}
      onAdd={by === "source" ? group => setForm({group}) : undefined} renderCell={renderCell}/>
    {form && <ItemForm board={board} initial={form.group} row={form.row} onClose={() => setForm(undefined)}/>}
    {updates && <ItemUpdates row={updates} onClose={() => setUpdates(undefined)}/>}
  </>;
}

type TableProps = {
  columns: BoardColumn[]; sort?: Order; onSort: (order?: Order) => void;
  selected: Set<string>; check: (rows: Item[], checked: boolean) => void;
  onRename: (row: Item) => void; onUpdates: (row: Item) => void; onAdd?: (id:string) => void;
  renderCell: (row: Item, column: BoardColumn) => React.ReactNode;
};

function BoardTables({groups, windowed, query, filter, field, clear, ...props}: TableProps & {
  groups:Group[]; windowed:boolean; query:string; filter:string; field:string; clear:()=>void;
}) {
  const {ref, view} = useBoardWindow(windowed);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const fields = useMemo(() => props.columns.slice(1), [props.columns]);
  const {left, width, column} = view ?? {};
  const slots = useMemo(() => columnSlots(fields, left, width, column),
    [fields, left, width, column]);
  const add = !!props.onAdd;
  const layout = useMemo(() => groupLayout(groups, collapsed, add, !!fields.length), [groups, collapsed, add, fields.length]);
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
  return <div className={"bd-scroll " + styles.scroll} ref={ref} tabIndex={0} aria-label="Board table" role="region">
    {!groups.length && <div className={styles.none}>No matching items
      <button className="bd-tool" onClick={clear}>Clear search and filter</button>
    </div>}
    <div className={view ? styles.window : undefined}
      style={view ? {height:layout.height, "--row-size":rowHeight + "px"} as CSSProperties : undefined}>
      {layout.sections.filter(section => inView(section,view)).map(({group, top, closed}) =>
        <TableGroup {...props} key={group.id} group={group} fields={fields} slots={slots}
          top={top} view={view} collapsed={closed} toggle={toggle}/>)}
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

function TableGroup({group, columns, sort, onSort, selected, check, onRename, onUpdates, onAdd, renderCell,
  fields, slots, top, view, collapsed, toggle}: TableProps & {
  group:Group; fields:BoardColumn[]; slots:Slot<BoardColumn>[]; top:number;
  view:ReturnType<typeof useBoardWindow>["view"]; collapsed:boolean; toggle:(id:string)=>void;
}) {
  const [limit, setLimit] = useState(40);
  const {rows} = group;
  const count = useMemo(() => rows.filter(r => selected.has(r.id)).length, [rows, selected]);
  const width = fields.reduce((sum,c) => sum + c.width, 0);
  const visible = rowSlots(view ? rows : rows.slice(0,limit), top, view);
  return <section data-group={group.id} className={"bd-group " + styles.group}
    style={{"--group":group.color, "--fields":width + "px", top:view ? top : undefined} as CSSProperties}>
    <div className="bd-grouphead">
      <button aria-expanded={!collapsed} onClick={() => toggle(group.id)} title={group.name}>
        {collapsed ? <ChevronRight size={16}/> : <ChevronDown size={16}/>}<span>{group.name}</span>
      </button>
      <small>{rows.length} {rows.length === 1 ? "item" : "items"}</small>
    </div>
    {!collapsed && <table aria-label={group.name} aria-rowcount={rows.length + 1 + Number(!!onAdd) + Number(!!fields.length)}>
      <colgroup><col className={styles.mark}/><col className={styles.name}/>
        {fields.map(c => <col key={c.id} style={{width:c.width}}/>)}
      </colgroup>
      <thead><tr>
        <th className="bd-marker"><input type="checkbox" aria-label={"Select " + group.name}
          checked={count === rows.length} ref={el => {if (el) el.indeterminate = count > 0 && count < rows.length;}}
          onChange={e => check(rows, e.target.checked)}/></th>
        {[{item:columns[0],index:-1}, ...slots].map(slot => {
          if ("gap" in slot) return <th aria-hidden key={"gap-"+slot.index} colSpan={slot.gap}/>;
          const c = slot.item;
          const active = sort?.column === c.id;
          return <th data-field={c.id} key={c.id} scope="col" aria-sort={active ? sort.desc ? "descending" : "ascending" : "none"}>
            <button title={"Sort by " + c.name} onClick={() => onSort(active && sort.desc ? undefined : {column:c.id, desc:active})}>
              {c.name}{active && (sort.desc ? <ArrowDown size={13}/> : <ArrowUp size={13}/>)}
            </button>
          </th>;
        })}
      </tr></thead>
      <tbody>
        {visible.map(slot => {
          if ("gap" in slot) return <tr key={"gap-"+slot.index} aria-hidden>
            <td colSpan={columns.length+1} className={styles.spacer} style={{height:slot.gap * rowHeight}}/>
          </tr>;
          const row = slot.item;
          return <tr data-item={row.id} aria-rowindex={slot.index+2} key={row.id} className={selected.has(row.id) ? "bd-selected" : undefined}>
            <td className="bd-marker"><input type="checkbox" aria-label={"Select " + row.name} checked={selected.has(row.id)}
              onChange={e => check([row], e.target.checked)}/></td>
            <td><div className="bd-namecell">
              <button className="bd-item-name" title={row.name} onClick={() => onRename(row)}>{row.name}</button>
              <button className="bd-updates" aria-label={"Updates for " + row.name} onClick={() => onUpdates(row)}>
                <MessageCircle size={16}/>{!!row.updates?.length && <span>{row.updates.length}</span>}
              </button>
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
            <button className="bd-quickbtn" onClick={() => onAdd(group.id)}>＋ Add item</button>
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
