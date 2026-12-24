"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlarmClock, Archive, ArrowDownWideNarrow, CircleAlert, CircleCheck, Columns3, House,
  HousePlus, ListFilter, ListTree, Plus, Search, SlidersHorizontal, Table2, Users, X,
} from "lucide-react";
import { pageSize, stages, type ListingQuery } from "@/lib/onboarding";
import { CastleError } from "@/lib/domain";
import { useCastle } from "../castle-context";
import { onboardingToday } from "@/lib/onboarding-plan";
import { ListingPanel } from "./listing-panel";
import type { ListingTarget } from "./listing-actions";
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
  const { employee } = useCastle();
  const [query, setQuery] = useState<ListingQuery>(() => ({ ...defaults, type: "list", view: "table", today: onboardingToday() }));
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const id = section === "new" ? undefined : section;
  const { list, details, save, download, move, batch } = useListings(query, id);
  const data = list.data;
  const removed = details.error instanceof CastleError && details.error.code === "NOT_FOUND";
  const detail = removed ? undefined : details.data?.pages[0];
  const archive = query.filter === "archived";
  const total = stages.reduce((sum, stage) => sum + (data?.byStage[stage] ?? 0), 0);
  const advanced = [query.assigneeId, query.stage, query.sort !== defaults.sort].filter(Boolean).length;
  const hasFilters = !!(query.assigneeId || query.stage || (!archive && query.filter !== "all"));
  const filtered = hasFilters || !!query.search;
  function apply(change: Partial<ListingQuery>) {
    setQuery(previous => ({ ...previous, page: 1, ...change }));
  }
  function reset(keepArchive = false) {
    setSearch("");
    apply({ ...defaults, filter: keepArchive && archive ? "archived" : "all" });
  }
  function clearSearch() {
    setSearch("");
    apply({ search: "" });
    searchInput.current?.focus();
  }
  async function applyAction({ action, listings }: ListingTarget) {
    await batch({ type: "batch", action, listings: listings.map(({ id, version, updatedAt }) => ({ id, version, updatedAt })) });
    if (query.page > 1 && data && data.listings.every(row => listings.some(item => item.id === row.id)) &&
        total <= query.page * pageSize) {
      apply({ page: query.page - 1 });
    }
  }
  useEffect(() => {
    const timeout = setTimeout(() => {
      setQuery(prev => prev.search === search.trim() ? prev : { ...prev, page: 1, search: search.trim() });
    }, search ? 180 : 0);
    return () => clearTimeout(timeout);
  }, [search]);
  useEffect(() => {
    const clock = setInterval(() => {
      const today = onboardingToday();
      setQuery(prev => prev.today === today ? prev : { ...prev, today });
    }, 60_000);
    return () => clearInterval(clock);
  }, []);
  const open = (item: string) => { window.location.hash = "castle/onboarding/" + item; };
  const restricted = (error: Error | null) => error instanceof CastleError && [401, 403].includes(error.status);
  if (restricted(list.error) || restricted(details.error)) return <div role="alert">Onboarding access is no longer available.</div>;
  const create = section === "new";
  const panelError = !data && list.isError ? list.error : !detail && details.isError ? details.error : null;
  const switchingView = data && (data.criteria.view !== query.view || (data.criteria.filter === "archived") !== archive);
  return <section className={"bd-theme " + s.screen} aria-label="Onboarding Team">
    <header className={s.heading}>
      <h1>Onboarding Team</h1>
      <button className={s.primary} disabled={!data} onClick={() => open("new")}><Plus size={17}/>New Listing</button>
    </header>
    <div className={s.tabs}>
      <button aria-pressed={!archive && query.view === "table"} onClick={() => apply({ view: "table", filter: archive ? "all" : query.filter })}><Table2/>Listings</button>
      <button aria-pressed={!archive && query.view === "pipeline"} onClick={() => apply({ view: "pipeline", stage: "", filter: archive ? "all" : query.filter })}><Columns3/>Pipeline</button>
      <button aria-label="Archived" aria-pressed={archive} onClick={() => {
        setSearch(""); apply({ ...defaults, filter: archive ? "all" : "archived", view: "table" });
      }}><Archive/>Archived{data && data.counts.archived > 0 && <span>{data.counts.archived}</span>}</button>
    </div>
    {list.isError && <div className={s.error} role="alert">
      {data ? "Showing saved results. " : ""}{list.error.message} <button onClick={() => void list.refetch()}>Try Again</button>
    </div>}
    {!data && !list.isError && <LoadingListings/>}
    {data && <>
      {!archive && <div role="group" aria-label="Filter by onboarding status" className={s.summary}>
        {metrics.map(([key, label, Icon]) => <button key={key} aria-pressed={query.filter === key} data-filter={key}
          onClick={() => apply({ filter: key === query.filter ? "all" : key, stage: "" })}>
          <span><Icon size={16}/>{label}</span><strong>{data.counts[key].toLocaleString()}</strong>
        </button>)}
      </div>}
      <div className={s.bar}>
        <div className={s.search}>
          <label htmlFor="listing-search"><Search size={16}/></label>
          <input id="listing-search" ref={searchInput} value={search} maxLength={180} placeholder="Search listings or contacts" aria-label="Search listings"
            onKeyDown={event => {
              if (event.key === "Escape" && search && !event.nativeEvent.isComposing) clearSearch();
            }}
            onChange={event => setSearch(event.target.value)}/>
          {search && <button type="button" aria-label="Clear search" onClick={clearSearch}><X size={14}/></button>}
        </div>
        <button className={s.toggle} aria-label="Filters and sort" aria-expanded={filtersOpen} aria-controls="listing-filters"
          onClick={() => setFiltersOpen(value => !value)}><SlidersHorizontal size={16}/>Filters{advanced > 0 && <span>{advanced}</span>}</button>
        {hasFilters && <button className={s.clear} onClick={() => reset(true)}>Clear Filters</button>}
        <div className={s.filters} id="listing-filters" data-open={filtersOpen}>
          {query.view === "table" && <label className={s.select} data-active={!!query.stage}><ListFilter size={16}/><select aria-label="Filter by stage" value={query.stage}
            onChange={event => apply({ stage: event.target.value as ListingQuery["stage"] })}>
            <option value="">All Stages</option>{stages.map(stage => <option key={stage}>{stage}</option>)}
          </select></label>}
          <label className={s.select} data-active={!!query.assigneeId}><Users size={16}/><select aria-label="Filter by assignee" value={query.assigneeId}
            onChange={event => apply({ assigneeId: event.target.value })}>
            <option value="">All Assignees</option><option value={employee.id}>Assigned To Me</option>
            {data.people.filter(p => p.id !== employee.id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="unassigned">Unassigned</option>
          </select></label>
          <label className={s.select} data-active={query.sort !== defaults.sort}><ArrowDownWideNarrow size={16}/><select aria-label="Sort listings" value={query.sort}
            onChange={event => apply({ sort: event.target.value as ListingQuery["sort"] })}>
            <option value="recent">Last Updated</option><option value="launch">Target Launch</option>
            <option value="followUp">Follow-up Date</option><option value="name">Listing Name</option>
          </select></label>
        </div>
      </div>
      <div aria-busy={list.isFetching} data-pending={list.isPlaceholderData} className={s.results}>
        {switchingView ? <LoadingListings/> : !data.listings.length ? <div className={s.empty}>
          <span>{filtered ? <Search/> : archive ? <Archive/> : <HousePlus/>}</span>
          <h2>{query.page > 1 ? "No More Listings" : filtered ? "No Matching Listings" : archive ? "No Archived Listings" : "Add Your First Listing"}</h2>
          <p>{query.page > 1 ? "Return to the first page to see the current results." : filtered ? "Try a different search or clear the current filters."
            : archive ? "Archived properties and their activity history will appear here." : "Start with a property name and address. Add contacts and track each step through launch."}</p>
          {query.page > 1 ? <button onClick={() => apply({ page: 1 })}>First Page</button>
            : filtered ? <button onClick={() => reset(true)}>Show All Listings</button>
            : !archive && <button onClick={() => open("new")}><Plus size={16}/>Add First Listing</button>}
        </div> : query.view === "table"
          ? <ListingTable key={JSON.stringify(data.criteria)} data={data} open={open} page={data.criteria.page}
              changePage={page => apply({ page })} today={query.today} total={total}
              pending={list.isPlaceholderData || search.trim() !== query.search} onAction={applyAction}/>
          : <Pipeline data={data} open={open} today={query.today} move={move} showAll={stage => apply({ view: "table", stage })}/>}
      </div>
    </>}
    {section && <ListingPanel key={section} listing={detail?.listing ?? null} people={data?.people ?? []}
        loading={!panelError && (!data || (!create && !detail))}
        loadError={panelError?.message}
        onRetry={() => { if (!data) void list.refetch(); else void details.refetch(); }}
        files={detail?.files ?? []}
        onAttach={async files => { if (id) await save({ type: "attach", id }, files); }}
        onRemoveFile={async fileId => { if (id) await save({ type: "removeFile", id, fileId }); }}
        onDownloadFile={download}
        events={details.data?.pages.flatMap(page => page.events) ?? []} moreEvents={!!details.hasNextPage}
        loadEvents={async () => { await details.fetchNextPage({ throwOnError: true }); }}
        onClose={replacePanel}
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
        onAction={applyAction}
        onLog={async (kind, text) => { if (id) await save({type:"log", id, kind, text}); }}/>}
  </section>;
}

function LoadingListings() {
  return <div className={s.skeleton} role="status" aria-label="Loading listings">
    {[0, 1, 2, 3].map(row => <div key={row} aria-hidden><span/><span/><span/><span/></div>)}
  </div>;
}
