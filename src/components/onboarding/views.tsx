import { useState } from "react";
import { faEllipsis } from "@fortawesome/free-solid-svg-icons";
import { AlarmClock, ArrowRight, BedDouble, Building, Building2, ChevronLeft, ChevronRight, CircleAlert, House, Hotel, TreePine, UserRound, X } from "lucide-react";
import { activeChecks, stageProgress, deadline } from "@/lib/onboarding-plan";
import { Risk, RiskIndicator } from "./workflow";
import { followUpDue, nextFollowUp, pageSize, stages, type Listing, type PropertyType, type Results, type Stage, type TeamMember } from "@/lib/onboarding";
import { formatDay } from "../work/work-logic";
import { Menu } from "../boards/ui";
import { ListingActions, ListingConfirmation, type ApplyListingAction, type ListingTarget } from "./listing-actions";
import s from "./screen.module.css";

type ViewProps = {
  data: Results; open: (id: string) => void; today: string;
};

const stageColors: Record<Stage,string> = {
  Intake: s.intake, "Listing Preparation": s.collecting, "Readiness Review": s.review, "Listing Creation": s.setup,
  "Listing Verification": s.verification, "Go-Live & Handover": s.handover, Live: s.live,
};
const propertyIcons: Record<PropertyType, typeof House> = {
  Apartment: Building2, Condo: Building, House, Townhouse: Hotel, Cabin: TreePine, Room: BedDouble,
  Villa: House, Unspecified: House, Other: House,
};
function Property({ item }: { item: Listing }) {
  const Icon = propertyIcons[item.propertyType];
  return <>
    <span className={s.propertyIcon} title={item.propertyType} aria-hidden><Icon size={18} strokeWidth={1.65}/></span>
    <span className={s.lines}><strong>{item.name}</strong><small>{item.address}</small></span>
  </>;
}
function Assignee({ person }: {person?: TeamMember}) {
  return <span className={s.assignee}>
    {person ? <b style={{ backgroundColor: person.color }} aria-hidden>{person.initials}</b> : <UserRound size={15}/>}
    <span>{person?.name ?? "Unassigned"}</span>
  </span>;
}
function Progress({ item }: {item: Listing}) {
  const steps = activeChecks(item.plan);
  const count = steps.filter(step => item.checklist.includes(step.id)).length;
  return <span className={s.tracking}>
    <span className={s.progress} data-complete={count === steps.length}
      title={count + " of " + steps.length + " complete"}>
      <progress max={steps.length} value={count} aria-label="Launch checklist"/>
      {count}/{steps.length}
    </span>
    <span>{stageProgress(item)}</span>
  </span>;
}
function FollowUp({ item, today }: {item: Listing; today: string}) {
  if (item.stage === "Live") return <span className={s.muted}>—</span>;
  const due = !item.archived && followUpDue(item, today);
  const next = nextFollowUp(item);
  const description = next === item.followUp ? item.nextStep :
    next === item.plan.licenceFollowUp ? "STR licence" :
    activeChecks(item.plan).find(step => item.plan.tasks[step.id]?.followUp === next)?.label;
  return <span className={s.lines} title={description}>
    <span className={due ? s.due : ""}>{due && <AlarmClock size={13}/>}
      {next ? (next === today ? "Today" : formatDay(next)) : "—"}</span>
    {description && <small>{description}</small>}
  </span>;
}

export function ListingTable({ data, open, today, page, changePage, total, pending, onAction }: ViewProps & {
  page: number; total: number; changePage: (page: number) => void;
  pending: boolean; onAction: ApplyListingAction;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState<ListingTarget>();
  const chosen = data.listings.filter(item => selected.includes(item.id));
  const all = chosen.length === data.listings.length;
  const people = new Map(data.people.map(p => [p.id, p]));
  const start = (page - 1) * pageSize;
  return <>
    {!pending && chosen.length > 0 && <div className={"bd-bulk " + s.bulk} role="group" aria-label="Selection actions">
      <strong aria-live="polite" aria-atomic="true"><span>{chosen.length}</span> {chosen.length === 1 ? "listing" : "listings"} selected</strong>
      <div className="bd-bulk-actions">
        <ListingActions archived={chosen[0].archived} onChoose={action => setTarget({ action, listings: chosen })}/>
      </div>
      <button type="button" aria-label="Clear selection" title="Clear selection" onClick={() => setSelected([])}><X size={17}/></button>
    </div>}
    <div className={s.surface}>
      <table className={s.table} aria-label="Onboarding listings">
        <thead><tr>
          <th><label className={s.selectPage} title="Select all listings on this page">
            <input type="checkbox" aria-label="Select all listings on this page" checked={all} disabled={pending}
              ref={box => { if (box) box.indeterminate = !all && chosen.length > 0; }}
              onChange={e => setSelected(e.target.checked ? data.listings.map(item => item.id) : [])}/>
            <span>Listing</span><span className={s.mobileLabel}>Select all on page</span>
          </label></th><th>Stage</th><th>Sales Representative</th><th>Specialist</th><th>Progress</th>
          <th>Follow-up</th><th>Target Launch</th><th className={s.contact}>Primary Contact</th><th aria-label="Actions"/>
        </tr></thead>
        <tbody>{data.listings.map(item => <tr key={item.id} data-selected={selected.includes(item.id)} onClick={() => open(item.id)}>
          <td><div className={s.listingCell}>
            <label className={s.selectRow} onClick={e => e.stopPropagation()}>
              <input type="checkbox" aria-label={"Select " + item.name} checked={selected.includes(item.id)} disabled={pending}
                onChange={e => setSelected(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))}/>
            </label>
            <button className={s.property} type="button" onClick={e => { e.stopPropagation(); open(item.id); }}
              aria-label={"Open " + item.name} title={item.name + " · " + item.address}>
              <Property item={item}/>
            </button>
          </div></td>
          <td><div className={s.stageCell}>
            <span className={s.stage + " " + stageColors[item.stage]}>{item.stage}</span>
            {!item.archived && <RiskIndicator listing={item} today={today}/>}
            {item.blocker && <span className={s.blocker} title={item.blocker}><CircleAlert size={12}/>Blocked</span>}
          </div></td>
          <td>
            <span className={s.mobileLabel} aria-hidden>Sales Representative</span>
            {item.salesRepresentative ?? <span className={s.muted}>—</span>}
          </td>
          <td aria-label={item.assigneeId ? undefined : "Unassigned specialist"}>
            {item.assigneeId && <>
              <span className={s.mobileLabel} aria-hidden>Specialist</span>
              <Assignee person={people.get(item.assigneeId)}/>
            </>}
          </td>
          <td><Progress item={item}/></td>
          <td><span className={s.mobileLabel}>Follow-up</span><FollowUp item={item} today={today}/></td>
          <td><span className={s.mobileLabel}>Target Launch</span>{item.targetDate ? formatDay(item.targetDate) : "—"}</td>
          <td className={s.contact}><span className={s.lines}>
            <span title={item.contactName}>{item.contactName || "—"}</span>
            <small title={item.contactEmail || item.contactPhone}>{item.contactEmail || item.contactPhone}</small>
          </span></td>
          <td onClick={e => e.stopPropagation()}>
            <Menu compact icon={faEllipsis} label={"Actions for " + item.name} disabled={pending}>
              {close => <ListingActions archived={item.archived} onChoose={action => {
                close();
                setTarget({ action, listings: [item] });
              }}/>}
            </Menu>
          </td>
        </tr>)}</tbody>
      </table>
      {total > pageSize && <footer className={s.pagination}>
        <span aria-live="polite">{start + 1}–{Math.min(total, start + pageSize)} of {total} listings</span>
        <div>
          <button aria-label="Previous page" disabled={page <= 1} onClick={() => changePage(page - 1)}><ChevronLeft size={16}/></button>
          {page} / {Math.ceil(total / pageSize)}
          <button aria-label="Next page" disabled={start + pageSize >= total} onClick={() => changePage(page + 1)}><ChevronRight size={16}/></button>
        </div>
      </footer>}
    </div>
    {target && <ListingConfirmation target={target} current={data.listings} onCancel={() => setTarget(undefined)}
      onConfirm={async selection => {
        await onAction(selection);
        setTarget(undefined);
        setSelected([]);
      }}/>}
  </>;
}

export function Pipeline({ data, open, today, move, showAll }: ViewProps & {
  move: (item: Listing, stage: Stage) => Promise<void>; showAll: (stage: Stage) => void;
}) {
  const [dragging, setDragging] = useState<Listing>();
  const [target, setTarget] = useState<Stage>();
  const [moving, setMoving] = useState<{ id: string; stage: Stage }>();
  const [error, setError] = useState("");
  const people = new Map(data.people.map(p => [p.id, p]));
  async function drop(stage: Stage) {
    setTarget(undefined);
    setDragging(undefined);
    if (!dragging || dragging.stage === stage) return;
    setMoving({ id: dragging.id, stage });
    try { await move(dragging, stage); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not move listing."); }
    finally { setMoving(undefined); }
  }
  // Preview the drop without mutating cached rows. A rejected move restores the original lane.
  const pending = moving && data.listings.find(item => item.id === moving.id && item.stage !== moving.stage);
  return <>
    {error && <div className={s.error} role="alert">{error} <button onClick={() => setError("")}>Dismiss</button></div>}
    <div className={s.pipeline} role="region" aria-label="Listing pipeline" tabIndex={0}>
      {stages.map(stage => {
        const items = data.listings.filter(item => item.stage === stage && item !== pending);
        const incoming = pending && moving?.stage === stage;
        if (incoming) items.unshift({ ...pending, stage });
        const count = (data.byStage[stage] ?? 0) + (incoming ? 1 : 0) - (pending?.stage === stage ? 1 : 0);
        return <section key={stage} className={s.lane + " " + stageColors[stage]} data-target={stage === target}
          onDragOver={e => { if (dragging) { e.preventDefault(); setTarget(stage); } }}
          onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(undefined);
          }}
          onDrop={e => { e.preventDefault(); void drop(stage); }}>
          <h2>{stage}<span>{count}</span></h2>
          {items.map(item => <button key={item.id} className={s.card} aria-label={"Open " + item.name}
            aria-description={item.assigneeId ? undefined : "Unassigned specialist"}
            disabled={moving?.id === item.id} aria-busy={moving?.id === item.id}
            data-dragging={dragging?.id === item.id} draggable={!item.archived && !moving}
            onDragStart={e => { setError(""); setDragging(item); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", item.id); }}
            onDragEnd={() => { setDragging(undefined); setTarget(undefined); }} onClick={() => open(item.id)}>
            <strong>{item.name}</strong>
            <span className={s.address}>{item.address}</span>
            {item.blocker && <span className={s.blocker}><CircleAlert size={13}/><span>{item.blocker}</span></span>}
            <Progress item={item}/>
            <span className={s.riskRow}>
              {!item.archived && <Risk listing={item} today={today}/>}
              {stage !== "Live" && <small>Due {formatDay(deadline(item.plan, stages.indexOf(stage), item.approvedOn))}</small>}
            </span>
            {item.stage !== "Live" && (nextFollowUp(item) || item.nextStep) && <FollowUp item={item} today={today}/>}
            {item.assigneeId && <Assignee person={people.get(item.assigneeId)}/>}
          </button>)}
          {!count && <p>No Listings</p>}
          {count > items.length && <button className={s.showAll} onClick={() => showAll(stage)}>View All {count} <ArrowRight size={14}/></button>}
        </section>;
      })}
    </div>
  </>;
}
