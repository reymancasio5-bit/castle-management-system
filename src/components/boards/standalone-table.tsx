"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, MessageCircle, Plus, Search } from "lucide-react";
import { faArrowDownShortWide, faEyeSlash, faFilter, faLayerGroup } from "@fortawesome/free-solid-svg-icons";
import type { BoardColumn, StandaloneBoard, StandaloneRow } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { csvFromRows } from "../operations/metrics";
import { CustomCell } from "./custom-cell";
import { readList } from "./column-values";
import { Summary } from "./cells";
import { accents, labelColor, type BoardRow } from "./types";
import { Menu, Modal } from "./ui";
import styles from "./standalone-board.module.css";

type Item = BoardRow & Pick<StandaloneRow, "groupId" | "updates">;
type Group = {id: string; name: string; color: string; rows: Item[]};
type Order = {column: string; desc: boolean};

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
  // A unique value on every row can produce thousands of groups. Keep search,
  // selection and exports on the full result while mounting tables in batches.
  const groupBatch = Math.min(30, Math.max(4, Math.floor(780 / board.columns.length)));
  const [groupLimit, setGroupLimit] = useState(groupBatch);
  const [selected, setSelected] = useState(new Set<string>());
  const [form, setForm] = useState<{group:string; row?: Item}>();
  const [updates, setUpdates] = useState<Item>();
  const [failed, setFailed] = useState({key:"", attempt:0});
  const rows = useMemo(() => board.rows.map(({id, cells, groupId, updates}): Item => ({
    id, name:cells.name, values:cells, groupId, updates, editable:true, createdAt:"", updatedAt:"",
  })), [board.rows]);
  const groups = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const match = filter.trim().toLocaleLowerCase();
    const filterColumn = board.columns.find(c => c.id === field)!;
    const filtered = rows.filter(row =>
      (!match || display(row, filterColumn).toLocaleLowerCase().includes(match)) &&
      (!query || Object.values(row.values).some(value => value.toLocaleLowerCase().includes(query))));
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
  }, [rows, board, search, field, filter, sort, by]);
  const columns = board.columns.filter(c => !hidden.includes(c.id));
  const matching = groups.flatMap(group => group.rows);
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
  function edit(rowId: string, columnId: string, value: string) {
    void mutate({type:"editBoardItem", boardId:board.id, rowId, columnId, value}).catch(() => {
      // Remount the uncontrolled input with the last saved value on rejected edits.
      setFailed(prev => ({key:rowId + columnId, attempt:prev.attempt + 1}));
    });
  }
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
        <label>Group items by<select value={by} onChange={e => {setBy(e.target.value); setGroupLimit(groupBatch); close();}}>
          <option value="source">Original groups</option><option value="none">No grouping</option>{options}
        </select></label>
      </div>}</Menu>
      <button className="bd-tool" disabled={!matching.length} title="Export visible columns to CSV"
        onClick={() => exportCsv(board, chosen.length ? chosen : matching, columns)}>
        <Download size={15}/>{chosen.length ? "Export selected (" + chosen.length + ")" : "Export CSV"}
      </button>
    </div>
    <div className={"bd-scroll " + styles.scroll} tabIndex={0} aria-label="Board table" role="region">
      {!matching.length && <div className={styles.none}>No matching items
        <button className="bd-tool" onClick={() => {setFilter(""); setSearch("");}}>Clear search and filter</button>
      </div>}
      {groups.slice(0, groupLimit).map(group => <TableGroup key={by + ":" + group.id} group={group} columns={columns} sort={sort} onSort={setSort}
        selected={selected} check={check} onRename={row => setForm({group:"",row})} onUpdates={setUpdates}
        onAdd={by === "source" ? () => setForm({group:group.id}) : undefined} renderCell={(row, column) => {
          const revision = failed.key === row.id + column.id ? failed.attempt : 0;
          const value = row.values[column.id] ?? "";
          const onChange = (text: string) => edit(row.id, column.id, text);
          if (column.type === "person-name") {
            return <PeopleNames label={column.name} key={revision} value={value} onChange={onChange}/>;
          }
          return <CustomCell column={column} key={revision} columns={board.columns} row={row} rows={rows}
            related={[]} value={value} readOnly={false} onChange={onChange}/>;
        }}/>)}
      {groups.length > groupLimit && <button className="bd-addgroup" onClick={() => setGroupLimit(groupLimit + groupBatch)}>
        Show more groups ({groups.length - groupLimit} remaining)
      </button>}
    </div>
    {form && <ItemForm board={board} initial={form.group} row={form.row} onClose={() => setForm(undefined)}/>}
    {updates && <ItemUpdates row={updates} onClose={() => setUpdates(undefined)}/>}
  </>;
}

function TableGroup({group, columns, sort, onSort, selected, check, onRename, onUpdates, onAdd, renderCell}: {
  group: Group; columns: BoardColumn[]; sort?: Order; onSort: (order?: Order) => void;
  selected: Set<string>; check: (rows: Item[], checked: boolean) => void;
  onRename: (row: Item) => void; onUpdates: (row: Item) => void; onAdd?: () => void;
  renderCell: (row: Item, column: BoardColumn) => React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const batch = Math.min(40, Math.max(5, Math.floor(2400 / columns.length)));
  const [limit, setLimit] = useState(batch);
  const {rows} = group;
  const count = rows.filter(r => selected.has(r.id)).length;
  const fields = columns.slice(1);
  const width = fields.reduce((sum,c) => sum + c.width, 0);
  return <section className={"bd-group " + styles.group} style={{"--group":group.color, "--fields":width + "px"} as CSSProperties}>
    <div className="bd-grouphead">
      <button aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)} title={group.name}>
        {collapsed ? <ChevronRight size={16}/> : <ChevronDown size={16}/>}<span>{group.name}</span>
      </button>
      <small>{rows.length} {rows.length === 1 ? "item" : "items"}</small>
    </div>
    {!collapsed && <table aria-label={group.name}>
      <colgroup><col className={styles.mark}/><col className={styles.name}/>
        {fields.map(c => <col key={c.id} style={{width:c.width}}/>)}
      </colgroup>
      <thead><tr>
        <th className="bd-marker"><input type="checkbox" aria-label={"Select " + group.name}
          checked={count === rows.length} ref={el => {if (el) el.indeterminate = count > 0 && count < rows.length;}}
          onChange={e => check(rows, e.target.checked)}/></th>
        {columns.map(c => {
          const active = sort?.column === c.id;
          return <th key={c.id} scope="col" aria-sort={active ? sort.desc ? "descending" : "ascending" : "none"}>
            <button title={"Sort by " + c.name} onClick={() => onSort(active && sort.desc ? undefined : {column:c.id, desc:active})}>
              {c.name}{active && (sort.desc ? <ArrowDown size={13}/> : <ArrowUp size={13}/>)}
            </button>
          </th>;
        })}
      </tr></thead>
      <tbody>
        {rows.slice(0,limit).map(row => <tr key={row.id} className={selected.has(row.id) ? "bd-selected" : undefined}>
          <td className="bd-marker"><input type="checkbox" aria-label={"Select " + row.name} checked={selected.has(row.id)}
            onChange={e => check([row], e.target.checked)}/></td>
          <td><div className="bd-namecell">
            <button className="bd-item-name" title={row.name} onClick={() => onRename(row)}>{row.name}</button>
            <button className="bd-updates" aria-label={"Updates for " + row.name} onClick={() => onUpdates(row)}>
              <MessageCircle size={16}/>{!!row.updates?.length && <span>{row.updates.length}</span>}
            </button>
          </div></td>
          {fields.map(c => <td key={c.id}>{renderCell(row,c)}</td>)}
        </tr>)}
        {limit < rows.length && <tr className="bd-addrow">
          <td className="bd-marker"/><td colSpan={columns.length}>
            <button className="bd-quickbtn" aria-label="Show more items" onClick={() => setLimit(limit + batch)}>
              Show more items ({rows.length - limit} remaining)
            </button>
          </td>
        </tr>}
        {onAdd && <tr className="bd-addrow">
          <td className="bd-marker"/><td colSpan={columns.length}>
            <button className="bd-quickbtn" onClick={onAdd}>＋ Add item</button>
          </td>
        </tr>}
      </tbody>
      {!!fields.length && <tfoot><tr>
        <td colSpan={2}/>{fields.map(c => <td key={c.id}><Summary column={c} rows={rows}/></td>)}
      </tr></tfoot>}
    </table>}
  </section>;
}
