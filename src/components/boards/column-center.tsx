"use client";

import { useState } from "react";
import { z } from "zod";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faAlignLeft, faArrowsLeftRight, faArrowUpRightFromSquare, faBarsStaggered,
  faCalendar, faCalendarDays, faChartSimple, faCheckSquare, faChevronUp,
  faCircleDot, faClipboardList, faClock, faCodeBranch, faDiagramProject,
  faEnvelope, faFileLines, faFlag, faFont, faGlobe, faHashtag,
  faHourglassHalf, faIdBadge, faLayerGroup, faLink, faList, faListOl,
  faLocationDot, faMagnifyingGlass, faPalette, faPaperclip, faPhone,
  faSquareRootVariable, faStar, faTableColumns, faTags, faThumbsUp,
  faTimeline, faTrash, faUser, faWandMagicSparkles, faXmark,
} from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { useCastle } from "../castle-context";
import type { BoardColumn } from "./types";
import { ColumnDialog } from "./column-dialog";
import "./column-center.css";

type Preset = {
  category: string;
  types: string[];
  name: string;
  icon: IconDefinition;
  color: string;
  description: string;
  options?: string[];
};

const emerald = "#00bd80";
const gold = "#efb600";
const violet = "#a357df";
const ocean = "#00aceb";
const indigo = "#5958db";
const pink = "#ee477b";
const teal = "#00b8c4";

const essentials = "Essentials";
const useful = "Super useful";
const team = "Team Power-Up";
const board = "Board Power-Up";
const combos = "Combos";
const templates = "My templates";
const categories = ["Featured", essentials, useful, team, board, combos, templates];
const featured = ["status", "people", "timeline", "date", "dropdown", "formula", "time-tracking", "progress"];
type Definition = [string, string, IconDefinition, string, string, string[]?];
function catalog(category: string, definitions: Definition[]): Preset[] {
  return definitions.map(([type, name, icon, color, description, options]) => ({
    types: type.split("+"), category, name, icon, color, description, options,
  }));
}

const presets = [
  ...catalog(essentials, [
    ["status", "Status", faLayerGroup, emerald, "Track each stage from start to finish.", ["To Do", "In Progress", "Blocked", "In Review", "Done"]],
    ["priority", "Priority", faChevronUp, gold, "Make the most urgent work easy to see.", ["Low", "Medium", "High", "Critical"]],
    ["label", "Label", faTags, violet, "Organize items with custom labels.", ["New Listing", "Recreation", "Relist"]],
    ["people", "People", faUser, ocean, "Assign one or more teammates to an item."],
    ["doc", "Doc", faFileLines, indigo, "Keep a shared document with each item."],
    ["numbers", "Numbers", faHashtag, gold, "Add costs, estimates or quantities."],
    ["timeline", "Timeline", faBarsStaggered, violet, "Plan a date range with a start and end."],
    ["date", "Date", faCalendar, emerald, "Track a deadline or milestone."],
    ["text", "Text", faFont, ocean, "Enter names, addresses or short notes."],
    ["long-text", "Long text", faAlignLeft, indigo, "Keep detailed notes in an expandable cell."],
    ["connect", "Connect boards", faDiagramProject, pink, "Link tasks and projects across boards."],
    ["mirror", "Mirror", faTableColumns, pink, "Display live values from linked items."],
  ]),
  ...catalog(useful, [
    ["checkbox", "Checkbox", faCheckSquare, emerald, "Check off individual steps."],
    ["link", "Link", faLink, ocean, "Open a website with a custom link title."],
    ["world-clock", "World clock", faGlobe, violet, "See the local time in another city."],
    ["item-id", "Item ID", faIdBadge, indigo, "Show the item’s unique reference."],
    ["phone", "Phone", faPhone, teal, "Save a phone number and place a call."],
    ["location", "Location", faLocationDot, pink, "Enter an address and open it on a map."],
    ["files", "Files", faPaperclip, indigo, "Attach and download files in this browser."],
  ]),
  ...catalog(team, [
    ["tags", "Tags", faTags, violet, "Mark items with searchable keywords."],
    ["vote", "Vote", faThumbsUp, ocean, "Vote on proposals and compare totals."],
    ["rating", "Rating", faStar, gold, "Give an item one to five stars."],
    ["creation-log", "Creation log", faClipboardList, emerald, "Show when the item was created."],
    ["last-updated", "Last updated", faClock, pink, "See when the item was last edited."],
    ["auto-number", "Auto number", faListOl, teal, "Number the items in sequence."],
    ["progress", "Progress tracking", faChartSimple, emerald, "Measure completed statuses and checkboxes."],
  ]),
  ...catalog(board, [
    ["button", "Button", faCircleDot, ocean, "Open item details with one click."],
    ["dropdown", "Dropdown", faList, violet, "Choose several options in a single cell.", ["Airbnb", "Booking", "Vrbo"]],
    ["week", "Week", faCalendarDays, indigo, "Schedule work by calendar week."],
    ["formula", "Formula", faSquareRootVariable, emerald, "Calculate a value from other columns."],
    ["country", "Country", faFlag, pink, "Choose a country or territory."],
    ["color", "Color picker", faPalette, violet, "Select and store a color swatch."],
    ["time-tracking", "Time tracking", faHourglassHalf, gold, "Start and stop a timer to log hours."],
    ["hour", "Hour", faClock, teal, "Set a specific time of day."],
    ["email", "Email", faEnvelope, ocean, "Store an address and compose a message."],
    ["dependencies", "Dependencies", faCodeBranch, pink, "List items that must be finished first."],
  ]),
  ...catalog(combos, [
    ["date+status", "Date + Status", faTimeline, emerald, "Add a due date and a workflow stage."],
    ["timeline+status", "Timeline + Status", faArrowsLeftRight, violet, "Plan an interval and monitor progress."],
    ["timeline+numbers", "Timeline + Numbers", faChartSimple, indigo, "Track the schedule and budget together."],
    ["connect+mirror", "Connect boards + Mirror", faArrowUpRightFromSquare, pink, "Link records and show a field from them."],
  ]),
];

export function columnTitle(type: string) {
  return presets.find(p => p.types.join("+") === type)?.name ?? type;
}
export function columnOptions(type: string) {
  return presets.find(p => p.types.join("+") === type)?.options?.slice();
}

// Keep only reusable settings. Neither the source ID nor item data belongs in a template.
const templateSettings = z.object({
  type: z.string().refine(type => presets.some(p => p.types.length === 1 && p.types[0] === type)),
  name: z.string().trim().min(1).max(180),
  width: z.number().min(40).max(1600),
  formula: z.string().max(4000).optional(),
  options: z.array(z.string().trim().min(1).max(180)).optional(),
  colors: z.array(z.string().regex(/^#[a-f0-9]{6}$/i)).optional(),
});
type Template = z.infer<typeof templateSettings>;
function loadTemplates(key: string): Template[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.flatMap(entry => {
      const result = templateSettings.safeParse(entry);
      return result.success ? [result.data] : [];
    });
  } catch {
    return [];
  }
}

type CenterProps = {
  onAdd: (types: string[]) => void;
  onClose: () => void;
  columns: BoardColumn[];
  onTemplate: (column: BoardColumn) => void;
};

function TemplateLibrary({columns, onTemplate, term}: Pick<CenterProps,"columns" | "onTemplate"> & {term: string}) {
  const {employee, mode} = useCastle();
  const key = "castle.column-templates.v1." + mode + "." + employee.id;
  const custom = columns.filter(c => !c.builtin);
  const [source, setSource] = useState(custom[0]?.id);
  const [saved, setSaved] = useState(() => loadTemplates(key));
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState<Template>();
  const chosen = custom.find(c => c.id === source);
  const visible = saved.filter(t => [t.name, columnTitle(t.type)].join(" ").toLowerCase().includes(term));
  const same = (a: Template, b: Template) => a.type === b.type && a.name === b.name;
  function store(next: Template[], note: string) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setSaved(next);
      setConfirm(undefined);
      setMessage(note);
    } catch {
      setMessage("Could not update templates. Check storage permissions and space in this browser.");
    }
  }
  function saveTemplate() {
    if (!chosen) return;
    const result = templateSettings.safeParse(chosen);
    if (!result.success) return setMessage("Check the settings for this column before saving.");
    const other = loadTemplates(key).filter(c => !same(c, result.data));
    store([result.data, ...other], result.data.name + " saved to My templates.");
  }
  if (term && !visible.length) return null;
  return <div className="column-library">
    {term ? <h3>{templates}</h3> : <>
      <p>Save a custom column for reuse on Tasks or Projects. Templates stay in this browser for {employee.name} and include only column settings. Cell values stay on the original board.</p>
      {custom.length ? <div className="column-template-save">
        <label>Custom column
          <select value={source} onChange={e => {setSource(e.target.value); setMessage("");}}>
            {custom.map(c => <option value={c.id} key={c.id}>{c.name} · {columnTitle(c.type)}</option>)}
          </select>
        </label>
        <button type="button" disabled={!chosen} onClick={saveTemplate}>
          {chosen && saved.some(t => same(t, chosen)) ? "Update template" : "Save template"}
        </button>
      </div> : <p>Add a custom column to this board first to save its settings here.</p>}
    </>}
    {message && <p role="status">{message}</p>}
    <div className="column-catalog">
      {visible.map(t => {
        const preset = presets.find(p => p.types[0] === t.type)!;
        return <article key={t.type + "." + t.name}>
          <span style={{backgroundColor:preset.color}}><FontAwesomeIcon icon={preset.icon}/></span>
          <div>
            <h4>{t.name}</h4>
            <p>{preset.name} · {t.width}px</p>
            {t.formula && <code>{t.formula}</code>}
            {t.options && <p>{t.options.join(" · ")}</p>}
            {t.colors && <div className="column-swatches">
              {t.colors.map((color,i) => <i key={i} style={{backgroundColor:color}} title={t.options?.[i]}/>)}
            </div>}
          </div>
          <footer>
            {confirm === t ? <>
              <button type="button" onClick={() => store(loadTemplates(key).filter(c => !same(c,t)), t.name + " removed from My templates.")}>Confirm delete</button>
              <button type="button" onClick={() => setConfirm(undefined)}>Cancel</button>
            </> : <>
              <button type="button" onClick={() => onTemplate({...t, id:crypto.randomUUID()})}>Add to board</button>
              <button type="button" aria-label="Delete template" title="Delete template" onClick={() => setConfirm(t)}><FontAwesomeIcon icon={faTrash}/></button>
            </>}
          </footer>
        </article>;
      })}
    </div>
    {!saved.length && !term && <p>No saved templates yet.</p>}
  </div>;
}

export function ColumnCenter({ onAdd, onClose, columns, onTemplate }: CenterProps) {
  const [category, setCategory] = useState(essentials);
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const choices = presets.filter(p => term
    ? [p.name, p.description, p.types.join(" ")].join(" ").toLowerCase().includes(term)
    : category === "Featured" ? featured.includes(p.types[0]) && p.types.length === 1 : p.category === category);

  return <ColumnDialog className="column-center" title="Column Center" onClose={onClose}>
    <header>
      <h2>Column Center</h2>
      <label className="column-search">
        <FontAwesomeIcon icon={faMagnifyingGlass} />
        <input aria-label="Search columns" autoFocus placeholder="Search" type="search" value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <button type="button" onClick={onClose} aria-label="Close Column Center"><FontAwesomeIcon icon={faXmark} /></button>
    </header>
    <div className="column-browser">
      <nav aria-label="Column categories">
        <h3>Categories</h3>
        {categories.map(name => <button type="button" key={name} aria-pressed={!term && category === name}
          onClick={() => { setCategory(name); setQuery(""); }}>{name}</button>)}
      </nav>
      <section key={term || category} aria-label="Available columns">
        <h3>{term ? "Search results" : category}</h3>
        <div className="column-catalog">
          {choices.map(p => <article key={p.name}>
            <span style={{ backgroundColor: p.color }}><FontAwesomeIcon icon={p.icon} /></span>
            <div><h4>{p.name}</h4><p>{p.description}</p></div>
            <button type="button" onClick={() => onAdd(p.types)}>Add to board</button>
          </article>)}
        </div>
        {!!term && !choices.length && <p className="column-no-match" role="status"><FontAwesomeIcon icon={faWandMagicSparkles}/> No matching standard columns.</p>}
        {(category === templates || !!term) && <TemplateLibrary columns={columns} onTemplate={onTemplate} term={term}/>}
      </section>
    </div>
  </ColumnDialog>;
}
