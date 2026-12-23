import { useLayoutEffect, useRef, useState } from "react";
import type { BoardColumn } from "@/lib/domain";

// The group title, header, item, add button and summary each use one row.
export const rowHeight = 35;
const groupGap = 28;
const step = rowHeight * 4;
const initial = {top:0, left:0, height:800, width:1280, row:"", column:"", group:""};
type View = typeof initial;

export function useBoardWindow(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(initial);
  useLayoutEffect(() => {
    const region = ref.current;
    if (!region || !enabled) return;
    // CellEditor uses a dialog portal outside the scroll region. Keep its
    // originating control when the mobile keyboard resizes the viewport.
    let anchor: Element | null = null;
    const remember = (event: Event) => {
      if (event.target instanceof Element) anchor = event.target;
    };
    const measure = () => {
      // Keep the focused editor mounted even on a scrollbar jump. Removing a
      // focused input can discard a draft without firing its blur handler.
      const active = document.activeElement;
      const focus = region.contains(active) ? active : active?.closest("dialog.bc-dialog") ? anchor : null;
      const row = focus?.closest<HTMLElement>("[data-item]")?.dataset.item ?? "";
      const column = focus?.closest<HTMLElement>("[data-field]")?.dataset.field ?? "";
      const group = focus?.closest<HTMLElement>("[data-group]")?.dataset.group ?? "";
      const top = Math.floor(region.scrollTop / step) * step;
      const left = Math.floor(region.scrollLeft / step) * step;
      const height = region.clientHeight;
      const width = region.clientWidth;
      setView(old => old.top === top && old.left === left && old.height === height && old.width === width &&
        old.row === row && old.column === column && old.group === group
        ? old : {top, left, height, width, row, column, group});
    };
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    region.addEventListener("focusin", remember);
    region.addEventListener("click", remember);
    region.addEventListener("scroll", measure, {passive:true});
    return () => {
      observer.disconnect();
      region.removeEventListener("focusin", remember);
      region.removeEventListener("click", remember);
      region.removeEventListener("scroll", measure);
    };
  }, [enabled]);
  return {ref, view:enabled ? view : undefined};
}

// Preserve the full scroll range with gaps instead of mounting hidden controls.
// A gap occupies the same space as the omitted rows or columns.
export type Slot<T> = {index:number; item:T} | {index:number; gap:number};
function slots<T extends {id:string}>(items:T[], start:number, end:number, pinned?:string) {
  const result:Slot<T>[] = [];
  const extra = pinned ? items.findIndex(item => item.id === pinned) : -1;
  let next = 0;
  function add(index:number) {
    if (index > next) result.push({index:next, gap:index-next});
    result.push({index, item:items[index]});
    next = index + 1;
  }
  if (extra >= 0 && extra < start) add(extra);
  for (let i = start; i < end; i++) add(i);
  if (extra >= end) add(extra);
  if (next < items.length) result.push({index:next, gap:items.length-next});
  return result;
}

export function columnSlots(fields:BoardColumn[], left = 0, width = Infinity, pinned?:string) {
  // Field offsets start after the sticky checkbox and title. Including their
  // width in the right margin gives a few extra columns for horizontal scroll.
  let x = 0, first = 0, end = 0;
  while (end < fields.length && x < left + width + 2 * step) {
    x += fields[end++].width;
    if (x < left - step) first = end;
  }
  return slots(fields, first, end, pinned);
}

export function rowSlots<T extends {id:string}>(rows:T[], top:number, view?:View) {
  if (!view) return slots(rows, 0, rows.length);
  const origin = top + 2 * rowHeight;
  const first = Math.min(rows.length, Math.max(0, Math.floor((view.top - step - origin) / rowHeight)));
  const end = Math.min(rows.length, Math.max(0, Math.ceil((view.top + view.height + 2 * step - origin) / rowHeight)));
  return slots(rows, first, end, view.row);
}

export function groupLayout<T extends {id:string; rows:unknown[]}>(
  groups:T[], collapsed:Set<string>, add:boolean, summary:boolean,
) {
  let height = 0;
  const sections = groups.map(group => {
    const top = height;
    const closed = collapsed.has(group.id);
    const lines = closed ? 1 : 2 + group.rows.length + Number(add) + Number(summary);
    height += lines * rowHeight + groupGap;
    return {group, top, bottom:height, closed};
  });
  return {height, sections};
}

export function inView(section:{group:{id:string}; top:number; bottom:number}, view?:View) {
  return !view || view.group === section.group.id ||
    (section.bottom >= view.top - step && section.top < view.top + view.height + 2 * step);
}
