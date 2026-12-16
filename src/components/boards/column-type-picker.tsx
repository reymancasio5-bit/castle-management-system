"use client";

import { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faArrowRight, faClockRotateLeft, faMagnifyingGlass, faXmark } from "@fortawesome/free-solid-svg-icons";
import { columnPreset, singleColumnPresets, type Preset } from "./column-center";
import { ColumnDialog } from "./column-dialog";
import type { BoardColumn } from "./types";
import s from "./column-type-picker.module.css";

type PickerProps = {
  column: BoardColumn;
  onClose: () => void;
  onChange: (type: string) => Promise<boolean>;
  error: string;
  pending: boolean;
  previousTypes: string[];
  linkedField: boolean;
};

function TypeIcon({preset}: {preset: Preset}) {
  return <span className={s.icon} style={{backgroundColor:preset.color}}><Icon icon={preset.icon}/></span>;
}

export function ColumnTypePicker({column, onChange, onClose, pending, error, previousTypes, linkedField}: PickerProps) {
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const current = columnPreset(column.type);
  const term = query.trim().toLowerCase();
  const choices = singleColumnPresets.filter(preset => preset.types[0] !== column.type &&
    [preset.name, preset.types[0], preset.description].some(text => text.toLowerCase().includes(term)));
  const selected = choices.find(preset => preset.types[0] === type);

  useEffect(() => {
    if (window.matchMedia("(pointer:fine)").matches) search.current?.focus();
  }, []);

  async function confirm() {
    if (selected && !pending && await onChange(type)) onClose();
  }

  return <ColumnDialog title="Change column type" className={s.picker} onClose={() => {if (!pending) onClose();}}>
    <header>
      <div>
        <h2>Change column type</h2>
        <p title={column.name}>{column.name}</p>
      </div>
      <button type="button" aria-label="Close" disabled={pending} onClick={onClose}><Icon icon={faXmark}/></button>
    </header>
    <div className={s.preview} aria-live="polite">
      <span>{current && <TypeIcon preset={current}/>}<span><small>Current type</small>{current?.name ?? column.type}</span></span>
      <Icon icon={faArrowRight}/>
      <span>{selected && <TypeIcon preset={selected}/>}<span><small>New type</small>{selected?.name ?? "Choose a type"}</span></span>
    </div>
    <label className={s.search}>
      <Icon icon={faMagnifyingGlass}/>
      <input ref={search} disabled={pending} type="search" aria-label="Search column types" placeholder="Search column types"
        value={query} onChange={event => { setQuery(event.target.value); setType(""); }}/>
    </label>
    <div className={s.choices} role="radiogroup" aria-label="New column type">
      {choices.map(preset => {
        const value = preset.types[0];
        return <label key={value} title={preset.description}>
          <TypeIcon preset={preset}/>
          {preset.name}
          {previousTypes.includes(value) && <span className={s.restore} title="Restore saved values"><Icon icon={faClockRotateLeft}/></span>}
          <input type="radio" name="column-type" value={value} aria-label={preset.name} checked={type===value} disabled={pending}
            onChange={() => setType(value)}/>
        </label>;
      })}
      {!choices.length && <p role="status">No matching column types.
        <button type="button" onClick={() => {setQuery(""); search.current?.focus();}}>Clear search</button>
      </p>}
    </div>
    <footer>
      <p aria-live="polite">
        {previousTypes.includes(type)
          ? "Switching back restores the saved values for this type and keeps your current values for later."
          : "Your current values are saved. Compatible values are copied to the new type. Other cells start empty."}
        {linkedField && " The original field stays active in your workspace."}
      </p>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div>
        <button type="button" onClick={onClose} disabled={pending}>Cancel</button>
        <button type="button" className={s.confirm} disabled={!selected || pending} onClick={confirm}>
          {pending ? "Changing…" : "Change type"}
        </button>
      </div>
    </footer>
  </ColumnDialog>;
}
