"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Apple, Flag, Hand, Heart, Lightbulb, PawPrint, Plane, Search, Smile, SmilePlus, Trophy, X } from "lucide-react";
import { categories, emoji } from "./emoji-data";
import styles from "./emoji.module.css";

const icons = [Smile, Hand, PawPrint, Apple, Trophy, Plane, Lightbulb, Heart, Flag];
const favorites = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🎉", "🔥"];

function Picker({ choose, close }: { choose: (glyph: string) => void; close: () => void }) {
  const [category, setCategory] = useState(0);
  const [search, setSearch] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase();
  const items = query ? emoji.flat().filter(item => item.terms.includes(query) || item.glyph === query) : emoji[category];
  const glyphs = [...new Set([...(!query && !category ? favorites : []), ...items.map(item => item.glyph)])];

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -8, ArrowDown: 8 }[event.key];
    if (index < 0 || !step) return;
    event.preventDefault();
    buttons[index + step]?.focus();
  }
  return <>
    <div className={styles.header}>
      <label><Search size={15}/><input type="search" aria-label="Search emoji" placeholder="Search emoji"
        value={search} maxLength={64} onChange={event => { setSearch(event.target.value); grid.current?.scrollTo(0, 0); }}
        onKeyDown={event => {
          if (event.key === "ArrowDown") { event.preventDefault(); grid.current?.querySelector("button")?.focus(); }
          if (event.key === "Enter") { event.preventDefault(); if (glyphs.length) choose(glyphs[0]); }
        }}/></label>
      <button type="button" aria-label="Close emoji picker" onClick={close}><X size={17}/></button>
    </div>
    <div className={styles.categories} role="group" aria-label="Emoji categories">
      {categories.map(([name], index) => {
        const Icon = icons[index];
        return <button type="button" key={name} aria-label={name} title={name} aria-pressed={!query && category === index}
          onClick={() => { setCategory(index); setSearch(""); grid.current?.scrollTo(0, 0); }}>
          <Icon size={17}/>
        </button>;
      })}
    </div>
    <strong className={styles.title}>{query ? "Search results" : categories[category][0]}</strong>
    <div className={styles.grid} ref={grid} onKeyDown={move}>
      {glyphs.map((glyph, index) => <button key={glyph} type="button" tabIndex={index ? -1 : 0}
        aria-label={glyph} onClick={() => choose(glyph)}>{glyph}</button>)}
      {!glyphs.length && <p role="status">No matching emoji</p>}
    </div>
  </>;
}

export function EmojiButton({ onSelect, className, disabled, reaction }: {
  onSelect: (glyph: string) => void; className?: string; disabled?: boolean; reaction?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const label = reaction ? "React" : "Insert emoji";
  useLayoutEffect(() => {
    const button = trigger.current;
    const picker = panel.current;
    if (!open || !button || !picker) return;
    const viewport = window.visualViewport;
    function position() {
      if (!button || !picker) return;
      const rect = button.getBoundingClientRect();
      const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      const left = Math.max(x + 8, Math.min(rect.left + rect.width / 2 - picker.offsetWidth / 2, x + width - picker.offsetWidth - 8));
      picker.style.maxHeight = Math.max(140, height - 16) + "px";
      const above = rect.top - picker.offsetHeight - 8;
      const top = above >= y + 8 ? above : Math.max(y + 8, Math.min(rect.bottom + 8, y + height - picker.offsetHeight - 8));
      Object.assign(picker.style, { left: left + "px", top: top + "px" });
    }
    position();
    if (matchMedia("(pointer: fine)").matches) picker.querySelector("input")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    viewport?.addEventListener("resize", position);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      viewport?.removeEventListener("resize", position);
    };
  }, [open]);
  function close() {
    panel.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  return <>
    <button ref={trigger} className={className} type="button" popoverTarget={id} disabled={disabled}
      aria-haspopup="dialog" aria-label={label} title={label} aria-expanded={open}>
      {reaction ? <SmilePlus size={16}/> : <Smile size={21}/>}
    </button>
    <div id={id} ref={panel} popover="auto" role="dialog" aria-label="Emoji picker"
      className={styles.picker} onToggle={event => setOpen(event.newState === "open")}>
      {open && <Picker choose={glyph => { close(); onSelect(glyph); }} close={close}/>}
    </div>
  </>;
}
