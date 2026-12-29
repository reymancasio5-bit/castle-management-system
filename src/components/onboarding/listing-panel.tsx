import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity, ArrowUpRight, Bath, BedDouble, CalendarDays,
  Check, CircleAlert, ClipboardCheck, Clock3, House, Mail, MapPin, MessageSquare,
  Paperclip, Pencil, Phone, Sparkles, Users, UserRound,
} from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { analyzeListing } from "@/lib/ai-client";
import { CastleError } from "@/lib/domain";
import { deadline, onboardingToday } from "@/lib/onboarding-plan";
import { hasPage } from "@/lib/page-access";
import { PlanFields, Workflow, IssueReports } from "./workflow";
import { formatDay } from "@/components/work/work-logic";
import type { ListingFile } from "@/lib/listing-files";
import {
  channels, checklist, contactKinds, emptyListing, followUpDue, listingInput, listingInputSchema, listingUpdateSchema,
  nextFollowUp, propertyTypes, salesRepresentatives, stages,
  type ContactKind, type Listing, type ListingEvent, type ListingInput, type Stage, type TeamMember,
} from "@/lib/onboarding";
import { AttachmentPicker, ListingAttachments, ListingLinks } from "./listing-attachments";
import { analysisKey, readAnalysis, saveAnalysis } from "./analysis-cache";
import { ListingActions, ListingConfirmation, type ApplyListingAction, type ListingTarget } from "./listing-actions";
import s from "./listing-panel.module.css";

interface PanelProps {
  listing: Listing | null;
  loading: boolean;
  loadError?: string;
  onRetry: () => void;
  files: ListingFile[];
  people: TeamMember[];
  events: ListingEvent[];
  moreEvents: boolean;
  loadEvents: () => Promise<void>;
  onClose: () => void;
  onSave: (input: ListingInput, version?: number, files?: File[]) => Promise<void>;
  onAttach: (files: File[]) => Promise<void>;
  onRemoveFile: (fileId: string) => Promise<void>;
  onDownloadFile: (file: ListingFile) => Promise<void>;
  onLog: (kind: ContactKind, text: string) => Promise<void>;
  onAction: ApplyListingAction;
}

type Draft = { original: ListingInput; input: ListingInput; version?: number; files: File[] };
type ExitAction = "close" | "cancel" | "reload";
type Confirmation = ExitAction | ListingTarget;
type Change = (patch: Partial<ListingInput>) => void;

// Keep the original revision for the entire edit, even if the listing refreshes.
function draftFor(listing: Listing | null, employeeId: string): Draft {
  const input = listing ? listingInput(listing) : emptyListing(employeeId);
  return { original: input, input, version: listing?.version, files: [] };
}

function toggle<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter(item => item !== value) : [...values, value];
}

function Routing({ input, change, people, creating }: { input: ListingInput; change: Change; people: TeamMember[]; creating?: boolean }) {
  const member = people.find(person => person.id === input.assigneeId);
  return <div className={s.routing}>
    <label className={s.field}>
      Stage
      <span className={s.stage} data-stage={input.stage}>
        <select name="stage" aria-label="Stage" title={input.stage} value={input.stage} disabled={creating}
          onChange={event => change({ stage: event.target.value as Stage })}>
          {stages.map(stage => <option key={stage}>{stage}</option>)}
        </select>
      </span>
    </label>
    <label className={s.field}>
      Sales Representative
      <select name="salesRepresentative" aria-label="Sales Representative" value={input.salesRepresentative ?? ""}
        onChange={event => change({ salesRepresentative: event.target.value as ListingInput["salesRepresentative"] })}>
        {!input.salesRepresentative && <option value="" disabled hidden>Select</option>}
        {salesRepresentatives.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    <label className={s.field}>
      Onboarding Specialist
      <span className={s.person}>
        {member ? <i aria-hidden="true" style={{ background: member.color }}>{member.initials}</i> :
          input.assigneeId && <UserRound size={16}/>}
        <select name="assigneeId" aria-label="Assigned to" title={member?.name} value={input.assigneeId}
          onChange={event => change({ assigneeId: event.target.value })}>
          {!input.assigneeId && <option value="" disabled>Choose a specialist</option>}
          {!member && input.assigneeId && <option value={input.assigneeId} disabled>Former Member</option>}
          {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </span>
    </label>
  </div>;
}

function Editor({ input, change, people, creating, busy, stale, save, cancel, files, setFiles }: {
  input: ListingInput; change: Change; people: TeamMember[]; creating: boolean; busy: boolean; stale: boolean;
  files: File[]; setFiles: (files: File[]) => void;
  save: (event: FormEvent<HTMLFormElement>) => void; cancel: () => void;
}) {
  const [editingLink, setEditingLink] = useState(false);
  const text = (name: keyof ListingInput, maxLength = 180) => ({
    name, maxLength, value: String(input[name]),
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change({ [name]: event.target.value }),
  });
  return <form className={s.form} onSubmit={save}>
    <div className={s.body}>
      <fieldset disabled={busy}>
        <section className={s.section}>
          <label className={s.field}>Listing Name
            <input required {...text("name")} placeholder="e.g. Cedar House"/>
          </label>
          <label className={s.field}>Property Address
            <input required {...text("address", 320)} placeholder="Street, unit, city, postal code"/>
          </label>
          <Routing input={input} change={change} people={people} creating={creating}/>
        </section>
        <section className={s.section}>
          <h3>Primary Contact</h3>
          <label className={s.field}>Contact Name
            <input {...text("contactName")} placeholder="Owner or property manager"/>
          </label>
          <div className={s.pair}>
            <label className={s.field}>Email<input type="email" {...text("contactEmail", 254)} placeholder="name@example.com"/></label>
            <label className={s.field}>Phone<input type="tel" {...text("contactPhone", 50)} placeholder="Include country code"/></label>
          </div>
        </section>
        <section className={s.section}>
          <h3>Attachments</h3>
          <AttachmentPicker pending={files} choose={setFiles} disabled={busy}/>
          <ListingLinks links={input.attachmentLinks} change={attachmentLinks => change({ attachmentLinks })}
            onEditingChange={setEditingLink} disabled={busy}/>
          {editingLink && <p className={s.hint}>Add or cancel the link before saving the listing.</p>}
        </section>
        <section className={s.section}>
          <h3>Onboarding Plan</h3>
          <PlanFields input={input} people={people} change={change}/>
          <div className={s.pair}>
            <label className={s.field}>Follow-up Date<input type="date" {...text("followUp")}/></label>
            <label className={s.field}>Target Launch<input type="date" {...text("targetDate")} value={input.targetDate || deadline(input.plan, 5)}/></label>
          </div>
          <label className={s.field}>Next Step
            <textarea rows={2} {...text("nextStep", 1000)} placeholder="What should the team do next?"/>
          </label>
          <label className={s.field}>Blocker
            <textarea rows={2} {...text("blocker", 1000)} placeholder="Leave blank if nothing is holding up launch"/>
          </label>
        </section>
        <section className={s.section}>
          <h3>Property Details</h3>
          <label className={s.field}>Property Type
            <select name="propertyType" value={input.propertyType}
              onChange={event => change({ propertyType: event.target.value as ListingInput["propertyType"] })}>
              {propertyTypes.map(kind => <option key={kind}>{kind}</option>)}
            </select>
          </label>
          <div className={s.capacity}>
            {(["bedrooms", "bathrooms", "guests"] as const).map(name => <label className={s.field} key={name}>
              {{ bedrooms: "Bedrooms", bathrooms: "Bathrooms", guests: "Guests" }[name]}
              <input type="number" min={name === "guests" ? 1 : 0} max={name === "guests" ? 1000 : 100}
                step={name === "bathrooms" ? 0.5 : 1} name={name} value={input[name] ?? ""} placeholder="—"
                onChange={event => change({ [name]: event.target.value ? event.target.valueAsNumber : null })}/>
            </label>)}
          </div>
          <fieldset className={s.channels}>
            <legend>Booking Channels</legend>
            {channels.map(channel => <label key={channel}>
              <input type="checkbox" name="channels" value={channel} checked={input.channels.includes(channel)}
                onChange={() => change({ channels: toggle(input.channels, channel) })}/>
              {channel}
            </label>)}
          </fieldset>
          <label className={s.field}>Listing URL
            <input type="url" {...text("listingUrl", 2048)} placeholder="https://"/>
          </label>
          <label className={s.field}>Notes
            <textarea rows={3} {...text("notes", 4000)} placeholder="Add notes about this property"/>
          </label>
        </section>
      </fieldset>
    </div>
    <footer className={s.actions}>
      <button type="button" className={s.button} disabled={busy} onClick={cancel}>Cancel</button>
      <button type="submit" className={s.primary} disabled={busy || stale || editingLink}>
        {busy ? "Saving…" : creating ? "Create Listing" : "Save Changes"}
      </button>
    </footer>
  </form>;
}

function NextStep({ listing }: { listing: Listing }) {
  const { employee, localAuth, mode } = useCastle();
  const { id, version, updatedAt, nextStep } = listing;
  const enabled = localAuth && hasPage(employee, "assistant") && hasPage(employee, "onboarding") &&
    !listing.archived && listing.stage !== "Live";
  const key = analysisKey(mode, employee.id, id);
  // Logging activity can change follow-up risk without incrementing the editable version.
  const revision = "checklist-2:" + version + ":" + updatedAt;
  const analysis = useQuery({
    queryKey: ["onboarding", mode, employee.id, "analysis", id, revision],
    initialData: () => enabled ? readAnalysis(key, revision) : undefined,
    queryFn: async ({ signal }) => {
      async function load() {
        // Another tab may have finished while this one waited for the lock.
        const saved = readAnalysis(key, revision);
        if (saved) return saved;
        const text = await analyzeListing(id, version, signal);
        signal.throwIfAborted();
        return saveAnalysis(key, text, revision);
      }
      return navigator.locks ? navigator.locks.request(key, { signal }, load) : load();
    },
    enabled, staleTime: Infinity,
    retry: false, retryOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const error = analysis.error instanceof CastleError ? analysis.error : null;
  const needsSetup = error?.code === "AI_NOT_CONFIGURED";
  const denied = error && [401, 403, 404].includes(error.status);
  const showAnalysis = enabled && !denied && (!needsSetup || employee.role === "Administrator");
  return <>
    {(nextStep || !showAnalysis) && <div><span>Next Step</span><p>{nextStep || "No next step recorded."}</p></div>}
    {showAnalysis && <div className={s.analysis}>
      <span><Sparkles size={14} aria-hidden/> AI Analysis
        {analysis.isSuccess && <time dateTime={analysis.data.generatedOn}>Generated {formatDay(analysis.data.generatedOn)}</time>}
      </span>
      <p role="status" className={analysis.isSuccess ? undefined : s.hint}>
        {analysis.isPending ? "Reviewing listing progress…" : analysis.isSuccess ? analysis.data.text :
          needsSetup ? "Set up AI on the server to enable listing analysis." :
          error?.status === 409 ? "Reopen the listing to review the latest changes." :
          error?.code.startsWith("AI_") || error?.code === "RATE_LIMITED" ? error.message : "Analysis is temporarily unavailable."}
      </p>
      {analysis.isSuccess && !analysis.data.persisted && <small className={s.hint}>Couldn’t save this analysis in your browser.</small>}
      {analysis.isError && !needsSetup && error?.status !== 409 &&
        <button type="button" onClick={() => void analysis.refetch()}>Retry analysis</button>}
    </div>}
  </>;
}

function ListingDetails({ listing, people, change, confirmAction }: {
  listing: Listing; people: TeamMember[]; change: Change; confirmAction: (action: ListingTarget["action"]) => void;
}) {
  const { contactName, contactEmail, contactPhone, targetDate, archived, stage } = listing;
  const followUp = nextFollowUp(listing);
  const phone = contactPhone.replace(/[^+0-9]/g, "");
  const today = onboardingToday();
  const overdue = !archived && followUpDue(listing, today) && followUp < today;
  return <>
    <fieldset disabled={archived}>
      <section className={s.section}>
        <Routing input={listing} people={people} change={change}/>
        <div className={s.plan}>
          <div className={s.pair}>
            <div><span><Clock3 size={14}/> Follow-up</span>
              <strong className={overdue ? s.overdue : undefined}>
                {followUp === today ? "Today" : followUp ? formatDay(followUp) : "Not Scheduled"}
                {overdue && " · Overdue"}
              </strong>
            </div>
            <div><span><CalendarDays size={14}/> Target Launch</span>
              <strong>{targetDate ? formatDay(targetDate) : "Not Scheduled"}</strong>
            </div>
          </div>
          <NextStep listing={listing}/>
          {listing.blocker && <div className={s.blocker}>
            <span><CircleAlert size={14}/> Blocker</span><p>{listing.blocker}</p>
          </div>}
        </div>
      </section>
    </fieldset>
    <IssueReports input={listing} change={change} people={people} archived={archived}/>
    <Workflow key={stage} input={listing} change={change} people={people} listing={listing}/>
    <section className={s.section}>
      <h3>Primary Contact</h3>
      {contactName && <strong>{contactName}</strong>}
      {contactEmail && <a href={"mailto:" + contactEmail}><Mail size={15}/>{contactEmail}</a>}
      {contactPhone && (phone ? <a href={"tel:" + phone}><Phone size={15}/>{contactPhone}</a> : <p>{contactPhone}</p>)}
      {!(contactName || contactPhone || contactEmail) && <p className={s.hint}>No contact recorded.</p>}
    </section>
    <section className={s.section}>
      <h3>Property Details</h3>
      <div className={s.facts}>
        <span><House size={15}/>{listing.propertyType}</span>
        {listing.bedrooms !== null && <span><BedDouble size={15}/>{listing.bedrooms} {listing.bedrooms === 1 ? "bedroom" : "bedrooms"}</span>}
        {listing.bathrooms !== null && <span><Bath size={15}/>{listing.bathrooms} {listing.bathrooms === 1 ? "bath" : "baths"}</span>}
        {listing.guests !== null && <span><Users size={15}/>{listing.guests} {listing.guests === 1 ? "guest" : "guests"}</span>}
      </div>
      {!!listing.channels.length && <p>{listing.channels.join(" · ")}</p>}
      {/^https?:\/\//i.test(listing.listingUrl) && <a href={listing.listingUrl} target="_blank" rel="noopener noreferrer">
        Open Listing <ArrowUpRight size={16}/>
      </a>}
      {listing.notes && <div><strong>Notes</strong><p>{listing.notes}</p></div>}
    </section>
    <div className={s.row}>
      <small className={s.hint}>Added {new Date(listing.createdAt).toLocaleDateString()}</small>
      <ListingActions panel archived={archived} onChoose={confirmAction}/>
    </div>
  </>;
}

const eventIcons = { Activity, Note: MessageSquare, Email: Mail, Call: Phone, Meeting: Users };

function Timeline({ events, moreEvents, load }: Pick<PanelProps, "events" | "moreEvents"> & { load: () => void }) {
  return <section className={s.section}>
    <h3>Activity History</h3>
    <ol className={s.timeline}>
      {events.map(event => {
        const Icon = eventIcons[event.kind];
        const date = new Date(event.createdAt);
        return <li key={event.id}>
          <i><Icon size={15}/></i>
          <div>
            <div className={s.byline}>
              <strong>{event.actorName}</strong>
              {event.kind !== "Activity" && <span>{event.kind}</span>}
              <time dateTime={event.createdAt} title={date.toLocaleString()}>
                {date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
              </time>
            </div>
            <p>{event.text}</p>
          </div>
        </li>;
      })}
    </ol>
    {!events.length && <p className={s.hint}>No activity recorded yet.</p>}
    {moreEvents && <button type="button" className={s.button} onClick={load}>Load Earlier Activity</button>}
  </section>;
}

function LoadingListing() {
  return <div className={s.skeleton} aria-hidden="true">
    <div className={s.nav}><i/><i/><i/></div>
    <div className={s.body}>
      <div className={s.routing}><i/><i/><i/></div>
      <i className={s.planPlaceholder}/>
      <i className={s.sectionPlaceholder}/>
      {checklist.filter(step => step.phase === 0).map(step => <div key={step.id}><i/><i/></div>)}
    </div>
  </div>;
}

export function ListingPanel({
  listing, onClose, onSave, onLog, onAction, people, events, moreEvents, loadEvents,
  files, onAttach, onRemoveFile, onDownloadFile, loading, loadError, onRetry,
}: PanelProps) {
  const { employee } = useCastle();
  const fileCountId = useId();
  const content = useRef<HTMLDivElement>(null);
  const [edits, setDraft] = useState<Draft | null>(null);
  // A missing listing during the first fetch must never initialize a blank edit.
  const ready = !loading && !loadError;
  const creating = ready && !listing;
  const draft = edits ?? (creating ? draftFor(null, employee.id) : null);
  const [view, setView] = useState<"onboarding" | "activity" | "files">("onboarding");
  const [kind, setKind] = useState<ContactKind>("Note");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [quickEdit, setQuickEdit] = useState<Partial<ListingInput>>();
  const working = useRef(false);
  const priorFocus = useRef<HTMLElement | null>(null);
  const mode = loading ? "loading" : loadError ? "error" : draft ? "editor" : "detail";
  const previousMode = useRef(mode);
  const dirty = !!draft && (draft.files.length > 0 || JSON.stringify(draft.input) !== JSON.stringify(draft.original));
  const unsaved = dirty || !!note.trim();
  const stale = !!draft && draft.version !== listing?.version;

  // Keep the route and its data mounted until Radix finishes the exit animation.
  useEffect(() => {
    if (!closing) return;
    let cancelled = false;
    const animations = content.current?.getAnimations() ?? [];
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (!cancelled) onClose();
    });
    return () => { cancelled = true; };
  }, [closing, onClose]);

  useEffect(() => {
    if (busy || confirm) return;
    // Radix handles entry and restores focus to the opener. When content changes
    // in place, move focus to the first logical control in the new view.
    const panel = content.current;
    const previous = priorFocus.current;
    priorFocus.current = null;
    if (previousMode.current !== mode) {
      previousMode.current = mode;
      panel?.querySelector<HTMLElement>('input[name="name"], button[aria-pressed=true], [data-retry], .dialog-close')
        ?.focus({ preventScroll: true });
    } else if (previous && panel?.contains(previous) && document.activeElement === document.body) {
      previous.focus({ preventScroll: true });
    }
  }, [mode, busy, confirm]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  async function run(operation: () => Promise<void>) {
    if (working.current) return;
    priorFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    working.current = true;
    setError("");
    setBusy(true);
    try { await operation(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Please try again."); }
    finally { working.current = false; setBusy(false); setQuickEdit(undefined); }
  }

  function save(input: ListingInput, version?: number, form?: HTMLFormElement, change?: Partial<ListingInput>) {
    const result = (listing ? listingUpdateSchema : listingInputSchema).safeParse(input);
    if (!result.success) {
      const issue = result.error.issues[0];
      setError(issue.message);
      const field = form?.elements.namedItem(String(issue.path[0]));
      if (field instanceof HTMLElement) field.focus();
      else form?.querySelector<HTMLInputElement>('input[name="checklist"]:not(:checked)')?.focus();
      return;
    }
    void run(async () => {
      setQuickEdit(change);
      await onSave(result.data, version, draft?.files.length ? draft.files : undefined);
      if (listing) setDraft(null);
    });
  }

  function exit(action: ExitAction) {
    setError("");
    setConfirm(null);
    if (action === "close") setClosing(true);
    else setDraft(action === "reload" && listing && !listing.archived ? draftFor(listing, employee.id) : null);
  }

  function requestExit(action: ExitAction) {
    if (working.current || confirm) return;
    if (action === "close" ? unsaved : dirty) setConfirm(action);
    else exit(action);
  }

  return <Dialog open={!closing} onOpenChange={open => { if (!open) requestExit("close"); }}>
    <DialogContent ref={content} className={s.panel} overlayClassName={s.shade} aria-busy={busy || loading}
      {...(creating && { "aria-describedby": undefined })}>
      <header className={s.header}>
        <div className={s.eyebrow}>
          <House size={15}/> Onboarding Team
          {ready && listing?.archived && <span>Archived</span>}
          {quickEdit && <small role="status">Saving…</small>}
        </div>
        <DialogTitle className={loading ? s.titlePlaceholder : undefined}>
          {loading ? "Loading listing…" : loadError ? "Unable To Open Listing" :
            draft ? listing ? "Edit Listing" : "New Listing" : listing?.name}
        </DialogTitle>
        {!creating && <DialogDescription className={loading ? s.addressPlaceholder : undefined} role={loadError ? "alert" : undefined}>
          {loading ? "Retrieving the latest property details." : loadError ||
            (draft ? listing?.name : <><MapPin size={15}/>{listing?.address}</>)}
        </DialogDescription>}
      </header>
      {loading ? <LoadingListing/> : loadError ? <div className={s.body}>
        <button type="button" className={s.primary} data-retry onClick={onRetry}>Try Again</button>
      </div> : <>
      {!draft && listing && <div className={s.nav}>
        <button type="button" aria-pressed={view === "onboarding"} onClick={() => { setView("onboarding"); setError(""); }} disabled={busy}>
          <ClipboardCheck size={16}/> Onboarding
        </button>
        <button type="button" aria-pressed={view === "activity"} onClick={() => { setView("activity"); setError(""); }} disabled={busy}>
          <Activity size={16}/> Activity{view !== "activity" && note.trim() && <i title="Draft" aria-hidden="true"/>}
        </button>
        <button type="button" aria-label="Files" aria-describedby={fileCountId}
          aria-pressed={view === "files"} disabled={busy}
          onClick={() => { setView("files"); setError(""); }}>
          <Paperclip size={15}/> Files <span id={fileCountId} className={s.fileCount}>{files.length + (listing.attachmentLinks?.length ?? 0)}</span>
        </button>
        {!listing.archived && <button type="button" className={s.button} disabled={busy} aria-label="Edit listing"
          onClick={() => { setError(""); setDraft(draftFor(listing, employee.id)); }}>
          <Pencil size={14}/><span>Edit Listing</span>
        </button>}
      </div>}
      {stale ? <div className={s.alert} role="alert">This listing changed while you were editing.
        <button type="button" onClick={() => requestExit("reload")}>Reload Latest</button>
      </div> : error && <div className={s.alert} role="alert">{error}</div>}
      {draft ? <Editor input={draft.input} files={draft.files} setFiles={next => {
        setError("");
        setDraft({ ...draft, files: next });
      }} change={patch => {
        setError("");
        setDraft({ ...draft, input: { ...draft.input, ...patch } });
      }} people={people} creating={!listing} busy={busy} stale={stale} save={event => {
        event.preventDefault();
        if (!stale) save(draft.input, draft.version, event.currentTarget);
      }} cancel={() => requestExit(listing ? "cancel" : "close")}/> :
        listing && <div className={s.body} key={view}>
          <fieldset disabled={busy}>
            {view === "files" ? <ListingAttachments listingId={listing.id} files={files} archived={listing.archived} busy={busy}
              links={listing.attachmentLinks}
              changeLinks={attachmentLinks => save({ ...listingInput(listing), attachmentLinks }, listing.version)}
              attach={selection => run(() => onAttach(selection))}
              remove={id => run(() => onRemoveFile(id))}
              download={file => run(() => onDownloadFile(file))}/>
            : view === "activity" ? <>
              {(!listing.archived || note) && <form className={s.composer} onSubmit={event => {
                event.preventDefault();
                if (note.trim() && !listing.archived) void run(async () => { await onLog(kind, note.trim()); setNote(""); });
              }}>
                <div className={s.kinds} role="group" aria-label="Activity type">
                  {contactKinds.map(item => {
                    const Icon = eventIcons[item];
                    return <button key={item} type="button" aria-pressed={item === kind} onClick={() => setKind(item)}>
                      <Icon size={15}/>{item}
                    </button>;
                  })}
                </div>
                <textarea aria-label="Activity details" value={note} maxLength={4000} rows={4}
                  placeholder={kind === "Note" ? "Leave a note for your team…" : `What came out of the ${kind.toLowerCase()}?`}
                  onChange={event => setNote(event.target.value)}
                  onKeyDown={event => {
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") event.currentTarget.form?.requestSubmit();
                  }}/>
                <div className={s.row}>
                  <small className={s.hint}>{listing.archived ? "Restore this listing to log activity." : note.length.toLocaleString() + " / 4,000"}</small>
                  <button type="submit" className={s.primary} disabled={!note.trim() || listing.archived}>
                    <Check size={15}/>{kind === "Note" ? "Add Note" : "Log " + kind}
                  </button>
                </div>
              </form>}
              <Timeline events={events} moreEvents={moreEvents} load={() => void run(loadEvents)}/>
            </> : <ListingDetails listing={quickEdit ? { ...listing, ...quickEdit } : listing} people={people}
              change={patch => save({ ...listingInput(listing), ...patch }, listing.version, undefined, patch)}
              confirmAction={action => { setError(""); setConfirm({ action, listings: [listing] }); }}/>}
          </fieldset>
        </div>}
      </>}
      {confirm && typeof confirm === "object" && <ListingConfirmation target={confirm} current={listing ? [listing] : []}
        unsavedNote={!!note.trim()} onCancel={() => setConfirm(null)}
        onConfirm={async target => { await onAction(target); exit("close"); }}/>}
      {typeof confirm === "string" && <Dialog open onOpenChange={open => { if (!open) setConfirm(null); }}>
        <DialogContent className={s.confirm}>
          <DialogTitle>Discard changes?</DialogTitle>
          <DialogDescription>
            {confirm === "reload" ? "Reloading the latest listing will discard your edits."
              : "Your unsaved changes will be lost."}
          </DialogDescription>
          <div className={s.actions}>
            <button type="button" className={s.button} onClick={() => setConfirm(null)}>Keep Editing</button>
            <button type="button" className={s.primary} onClick={() => exit(confirm)}>Discard Changes</button>
          </div>
        </DialogContent>
      </Dialog>}
    </DialogContent>
  </Dialog>;
}
