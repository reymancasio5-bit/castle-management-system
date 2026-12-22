"use client";

import { useEffect, useState } from "react";
import {
  AlarmClock, Archive, ArrowDownWideNarrow, CircleAlert, CircleCheck, Columns3, House,
  HousePlus, ListFilter, ListTree, Plus, RefreshCw, Search, Table2, Users, X,
} from "lucide-react";
import { listingInput, listingInputSchema, stages, type ListingQuery } from "@/lib/onboarding";
import { CastleError } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { localDay } from "../work/work-logic";
import { ListingPanel } from "./listing-panel";
import { useListings } from "./use-listings";
import { ListingTable, Pipeline } from "./views";
import s from "./screen.module.css";

const metrics = [
  ["all", "All listings", House], ["active", "In progress", ListTree], ["due", "Follow-ups due", AlarmClock],
  ["blocked", "Blocked", CircleAlert], ["live", "Live", CircleCheck],
] as const;
const defaults = { filter: "all", assigneeId: "", stage: "", search: "", sort: "recent", page: 1 } as const;

function replacePanel(id = "") {
  const oldURL = window.location.href;
  window.history.replaceState(null, "", "#castle/onboarding" + (id ? "/" + id : ""));
  window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href }));
}

export default function OnboardingScreen({ section }: {section?: string}) {
  const { employee, notify } = useCastle();
  const [query, setQuery] = useState<ListingQuery>(() => ({ ...defaults, type: "list", view: "table", today: localDay() }));
  const [search, setSearch] = useState("");
  const id = section === "new" ? undefined : section;
  const { list, details, save, download } = useListings(query, id);
  const data = list.data;
  const detail = details.data?.pages[0];
  const archive = query.filter === "archived";
  const total = stages.reduce((sum, stage) => sum + (data?.byStage[stage] ?? 0), 0);
  const filtered = !!(query.assigneeId || query.stage || search || (!archive && query.filter !== "all"));
  function apply(change: Partial<ListingQuery>) {
    setQuery(previous => ({ ...previous, page: 1, ...change }));
  }
  function reset(keepArchive = false) {
    setSearch("");
    apply({ ...defaults, filter: keepArchive && archive ? "archived" : "all" });
  }
  useEffect(() => {
    const timeout = setTimeout(() => {
      setQuery(prev => prev.search === search.trim() ? prev : { ...prev, page: 1, search: search.trim() });
    }, 250);
    return () => clearTimeout(timeout);
  }, [search]);
  useEffect(() => {
    const clock = setInterval(() => {
      const today = localDay();
      setQuery(prev => prev.today === today ? prev : { ...prev, today });
    }, 60_000);
    return () => clearInterval(clock);
  }, []);
  const open = (item: string) => { window.location.hash = "castle/onboarding/" + item; };
  const restricted = (error: Error | null) => error instanceof CastleError && [401, 403].includes(error.status);
  if (restricted(list.error) || restricted(details.error)) return <div role="alert">Onboarding access is no longer available.</div>;
  const create = section === "new";
  const readable = data && !list.isError;
  const panelError = details.isError && !details.isFetchNextPageError;
  return <section className={"bd-theme " + s.screen} aria-label="Listing onboarding">
    <header className={s.heading}>
      <h1>Listing onboarding</h1>
      <div>
        <button aria-label="Refresh listings" title="Refresh listings" disabled={list.isFetching} className={s.icon}
          onClick={() => void list.refetch()}><RefreshCw size={16}/></button>
        <button className={s.primary} disabled={!readable} onClick={() => open("new")}><Plus size={17}/>New listing</button>
      </div>
    </header>
    <div className={s.tabs}>
      <button aria-pressed={!archive && query.view === "table"} onClick={() => apply({ view: "table", filter: archive ? "all" : query.filter })}><Table2/>Listings</button>
      <button aria-pressed={!archive && query.view === "pipeline"} onClick={() => apply({ view: "pipeline", stage: "", filter: archive ? "all" : query.filter })}><Columns3/>Pipeline</button>
      <button aria-label="Archived" aria-pressed={archive} onClick={() => {
        setSearch(""); apply({ ...defaults, filter: archive ? "all" : "archived", view: "table" });
      }}><Archive/>Archived{data && data.counts.archived > 0 && <span>{data.counts.archived}</span>}</button>
    </div>
    {list.isError ? <div className={s.error} role="alert">
      {list.error.message} <button onClick={() => void list.refetch()}>Try again</button>
    </div> : !data ? <div className={s.skeleton} role="status">Loading listings…</div> : <>
      {!archive && <div role="group" aria-label="Filter by onboarding status" className={s.summary}>
        {metrics.map(([key, label, Icon]) => <button key={key} aria-pressed={query.filter === key} data-filter={key}
          onClick={() => apply({ filter: key === query.filter ? "all" : key, stage: "" })}>
          <span><Icon size={16}/>{label}</span><strong>{data.counts[key].toLocaleString()}</strong>
        </button>)}
      </div>}
      <div className={s.bar}>
        <label className={s.search}><Search size={16}/>
          <input value={search} maxLength={180} placeholder="Search listings or contacts" aria-label="Search listings"
            onChange={event => setSearch(event.target.value)}/>
          {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={14}/></button>}
        </label>
        {query.view === "table" && <label className={s.select}><ListFilter size={16}/><select aria-label="Filter by stage" value={query.stage}
          onChange={event => apply({ stage: event.target.value as ListingQuery["stage"] })}>
          <option value="">All stages</option>{stages.map(stage => <option key={stage}>{stage}</option>)}
        </select></label>}
        <label className={s.select}><Users size={16}/><select aria-label="Filter by assignee" value={query.assigneeId}
          onChange={event => apply({ assigneeId: event.target.value })}>
          <option value="">All assignees</option><option value={employee.id}>Assigned to me</option>
          {data.people.filter(p => p.id !== employee.id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="unassigned">Unassigned</option>
        </select></label>
        <label className={s.select}><ArrowDownWideNarrow size={16}/><select aria-label="Sort listings" value={query.sort}
          onChange={event => apply({ sort: event.target.value as ListingQuery["sort"] })}>
          <option value="recent">Last updated</option><option value="launch">Target launch</option>
          <option value="followUp">Follow-up date</option><option value="name">Listing name</option>
        </select></label>
        {filtered && <button className={s.clear} onClick={() => reset(true)}>Clear filters</button>}
      </div>
      <div aria-busy={list.isFetching} className={s.results}>
        {!data.listings.length ? <div className={s.empty}>
          <span>{filtered ? <Search/> : archive ? <Archive/> : <HousePlus/>}</span>
          <h2>{query.page > 1 ? "No more listings" : filtered ? "No matching listings" : archive ? "No archived listings" : "Add your first listing"}</h2>
          <p>{query.page > 1 ? "Return to the first page to see the current results." : filtered ? "Try a different search or clear the current filters."
            : archive ? "Archived properties and their activity history will appear here." : "Start with a property name and address. Add contacts and track each step through launch."}</p>
          {query.page > 1 ? <button onClick={() => apply({ page: 1 })}>First page</button>
            : filtered ? <button onClick={() => reset(true)}>Show all listings</button>
            : !archive && <button onClick={() => open("new")}><Plus size={16}/>Add first listing</button>}
        </div> : query.view === "table"
          ? <ListingTable data={data} open={open} page={query.page} changePage={page => apply({ page })} today={query.today} total={total}/>
          : <Pipeline data={data} open={open} today={query.today} showAll={stage => apply({ view: "table", stage })}
              move={async (item, stage) => {
                const result = listingInputSchema.safeParse({ ...listingInput(item), stage });
                if (!result.success) throw new Error(result.error.issues[0].message);
                await save({ type: "update", id: item.id, version: item.version, input: result.data });
                notify("Moved to " + stage + ".");
              }}/>}
      </div>
    </>}
    {section && data && (create || (detail && !panelError)) ?
      <ListingPanel key={section} listing={detail?.listing ?? null} people={data.people}
        files={detail?.files ?? []}
        onAttach={async files => { if (id) await save({ type: "attach", id }, files); }}
        onRemoveFile={async fileId => { if (id) await save({ type: "removeFile", id, fileId }); }}
        onDownloadFile={download}
        events={details.data?.pages.flatMap(page => page.events) ?? []} moreEvents={!!details.hasNextPage}
        loadEvents={async () => { await details.fetchNextPage({ throwOnError: true }); }}
        onClose={() => replacePanel()}
        onSave={async (input, version, files) => {
          if (create) {
            const result = await save({ type: "create", input }, files);
            reset();
            replacePanel(result.listing.id);
          } else {
            if (!id || version === undefined) throw new Error("Reopen the listing to review the latest changes.");
            await save({ type: "update", id, version, input }, files);
          }
        }}
        onArchive={async () => {
          if (!detail) return;
          await save({ type: "archive", id: detail.listing.id, version: detail.listing.version, archived: !detail.listing.archived });
          replacePanel();
        }}
        onLog={async (kind, text) => { if (id) await save({type:"log", id, kind, text}); }}/>
      : id && !list.isError && <Dialog open onOpenChange={open => { if (!open) replacePanel(); }}>
        <DialogContent><DialogTitle>{panelError ? "Unable to open listing" : "Loading listing…"}</DialogTitle>
          <DialogDescription>{panelError ? details.error?.message : "Retrieving the latest property details."}</DialogDescription>
          {panelError && <button className={s.clear} onClick={() => void details.refetch()}>Try again</button>}
        </DialogContent></Dialog>}
  </section>;
}
