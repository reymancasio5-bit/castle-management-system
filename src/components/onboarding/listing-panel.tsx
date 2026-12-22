import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Activity, Archive, ArchiveRestore, ArrowUpRight, Bath, BedDouble, CalendarDays,
  Check, CircleAlert, ClipboardCheck, Clock3, House, Mail, MapPin, MessageSquare,
  Paperclip, Pencil, Phone, Users, UserRound,
} from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatDay, localDay } from "@/components/work/work-logic";
import type { ListingFile } from "@/lib/listing-files";
import {
  channels, checklist, contactKinds, emptyListing, followUpDue, listingInput, listingInputSchema, propertyTypes, stages,
  type ContactKind, type Listing, type ListingEvent, type ListingInput, type Stage, type TeamMember,
} from "@/lib/onboarding";
import { AttachmentPicker, ListingAttachments } from "./listing-attachments";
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
  onArchive: () => Promise<void>;
}

type Draft = { original: ListingInput; input: ListingInput; version?: number; files: File[] };
type ExitAction = "close" | "cancel" | "reload";
type Confirmation = ExitAction | { version: number; restoring: boolean };
type Change = (patch: Partial<ListingInput>) => void;

// Keep the original revision for the entire edit, even if the listing refreshes.
function draftFor(listing: Listing | null, employeeId: string): Draft {
  const input = listing ? listingInput(listing) : emptyListing(employeeId);
  return { original: input, input, version: listing?.version, files: [] };
}

function toggle<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter(item => item !== value) : [...values, value];
}

function Routing({ input, change, people }: { input: ListingInput; change: Change; people: TeamMember[] }) {
  const member = people.find(person => person.id === input.assigneeId);
  return <div className={s.pair}>
    <label className={s.field}>
      Stage
      <span className={s.stage} data-stage={input.stage}>
        <select name="stage" aria-label="Stage" value={input.stage}
          onChange={event => change({ stage: event.target.value as Stage })}>
          {stages.map(stage => <option key={stage}>{stage}</option>)}
        </select>
      </span>
    </label>
    <label className={s.field}>
      Assigned to
      <span className={s.person}>
        {member ? <i aria-hidden="true" style={{ background: member.color }}>{member.initials}</i> : <UserRound size={16}/>}
        <select name="assigneeId" aria-label="Assigned to" value={input.assigneeId}
          onChange={event => change({ assigneeId: event.target.value })}>
          <option value="">Unassigned</option>
          {!member && input.assigneeId && <option value={input.assigneeId} disabled>Former member</option>}
          {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </span>
    </label>
  </div>;
}

function Checklist({ input, change, locked }: { input: ListingInput; change: Change; locked?: boolean }) {
  const count = input.checklist.length;
  return <section className={s.section} data-complete={count === checklist.length}>
    <div className={s.row}>
      <h3>Launch checklist</h3>
      <span className={s.count}>{count} / {checklist.length} complete</span>
    </div>
    <progress aria-label="Launch checklist progress" value={count} max={checklist.length}/>
    <div className={s.checks}>
      {checklist.map(item => <label key={item.id}>
        <input type="checkbox" name="checklist" disabled={locked} checked={input.checklist.includes(item.id)}
          onChange={() => change({ checklist: toggle(input.checklist, item.id) })}/>
        <span>{item.label}</span>
      </label>)}
    </div>
    {locked && <p className={s.hint}>Move the listing out of Live to reopen a checklist item.</p>}
  </section>;
}

function Editor({ input, change, people, creating, busy, stale, save, cancel, files, setFiles }: {
  input: ListingInput; change: Change; people: TeamMember[]; creating: boolean; busy: boolean; stale: boolean;
  files: File[]; setFiles: (files: File[]) => void;
  save: (event: FormEvent<HTMLFormElement>) => void; cancel: () => void;
}) {
  const text = (name: keyof ListingInput, maxLength = 180) => ({
    name, maxLength, value: String(input[name]),
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change({ [name]: event.target.value }),
  });
  return <form className={s.form} onSubmit={save}>
    <div className={s.body}>
      <fieldset disabled={busy}>
        <section className={s.section}>
          <label className={s.field}>Listing name
            <input required {...text("name")} placeholder="e.g. Cedar House"/>
          </label>
          <label className={s.field}>Property address
            <input required {...text("address", 320)} placeholder="Street, unit, city, postal code"/>
          </label>
          <Routing input={input} change={change} people={people}/>
        </section>
        <section className={s.section}>
          <h3>Primary contact</h3>
          <label className={s.field}>Contact name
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
        </section>
        <section className={s.section}>
          <h3>Onboarding plan</h3>
          <div className={s.pair}>
            <label className={s.field}>Follow-up date<input type="date" {...text("followUp")}/></label>
            <label className={s.field}>Target launch<input type="date" {...text("targetDate")}/></label>
          </div>
          <label className={s.field}>Next step
            <textarea rows={2} {...text("nextStep", 1000)} placeholder="What should the team do next?"/>
          </label>
          <label className={s.field}>Blocker
            <textarea rows={2} {...text("blocker", 1000)} placeholder="Leave blank if nothing is holding up launch"/>
          </label>
        </section>
        <section className={s.section}>
          <h3>Property details</h3>
          <label className={s.field}>Property type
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
            <legend>Booking channels</legend>
            {channels.map(channel => <label key={channel}>
              <input type="checkbox" name="channels" value={channel} checked={input.channels.includes(channel)}
                onChange={() => change({ channels: toggle(input.channels, channel) })}/>
              {channel}
            </label>)}
          </fieldset>
          <label className={s.field}>Listing URL
            <input type="url" {...text("listingUrl", 2048)} placeholder="https://"/>
          </label>
        </section>
        <Checklist input={input} change={change}/>
      </fieldset>
    </div>
    <footer className={s.actions}>
      <button type="button" className={s.button} disabled={busy} onClick={cancel}>Cancel</button>
      <button type="submit" className={s.primary} disabled={busy || stale}>
        {busy ? "Saving…" : creating ? "Create listing" : "Save changes"}
      </button>
    </footer>
  </form>;
}

function ListingDetails({ listing, people, change, confirmArchive }: {
  listing: Listing; people: TeamMember[]; change: Change; confirmArchive: () => void;
}) {
  const { contactName, contactEmail, contactPhone, followUp, targetDate, archived, stage } = listing;
  const phone = contactPhone.replace(/[^+0-9]/g, "");
  const today = localDay();
  const overdue = !archived && followUpDue(listing, today) && followUp < today;
  return <>
    <fieldset disabled={archived}>
      <section className={s.section}>
        <Routing input={listing} people={people} change={change}/>
        <div className={s.plan}>
          <div className={s.pair}>
            <div><span><Clock3 size={14}/> Follow-up</span>
              <strong className={overdue ? s.overdue : undefined}>
                {followUp === today ? "Today" : followUp ? formatDay(followUp) : "Not scheduled"}
                {overdue && " · Overdue"}
              </strong>
            </div>
            <div><span><CalendarDays size={14}/> Target launch</span>
              <strong>{targetDate ? formatDay(targetDate) : "Not scheduled"}</strong>
            </div>
          </div>
          <div><span>Next step</span><p>{listing.nextStep || "No next step recorded."}</p></div>
          {listing.blocker && <div className={s.blocker}>
            <span><CircleAlert size={14}/> Blocker</span><p>{listing.blocker}</p>
          </div>}
        </div>
      </section>
      <Checklist input={listing} change={change} locked={stage === "Live" && !archived}/>
    </fieldset>
    <section className={s.section}>
      <h3>Primary contact</h3>
      {contactName && <strong>{contactName}</strong>}
      {contactEmail && <a href={"mailto:" + contactEmail}><Mail size={15}/>{contactEmail}</a>}
      {contactPhone && (phone ? <a href={"tel:" + phone}><Phone size={15}/>{contactPhone}</a> : <p>{contactPhone}</p>)}
      {!(contactName || contactPhone || contactEmail) && <p className={s.hint}>No contact recorded.</p>}
    </section>
    <section className={s.section}>
      <h3>Property details</h3>
      <div className={s.facts}>
        <span><House size={15}/>{listing.propertyType}</span>
        {listing.bedrooms !== null && <span><BedDouble size={15}/>{listing.bedrooms} {listing.bedrooms === 1 ? "bedroom" : "bedrooms"}</span>}
        {listing.bathrooms !== null && <span><Bath size={15}/>{listing.bathrooms} {listing.bathrooms === 1 ? "bath" : "baths"}</span>}
        {listing.guests !== null && <span><Users size={15}/>{listing.guests} {listing.guests === 1 ? "guest" : "guests"}</span>}
      </div>
      {!!listing.channels.length && <p>{listing.channels.join(" · ")}</p>}
      {/^https?:\/\//i.test(listing.listingUrl) && <a href={listing.listingUrl} target="_blank" rel="noopener noreferrer">
        Open listing <ArrowUpRight size={16}/>
      </a>}
    </section>
    <div className={s.row}>
      <small className={s.hint}>Added {new Date(listing.createdAt).toLocaleDateString()}</small>
      <button type="button" className={s.button} onClick={confirmArchive}>
        {archived ? <><ArchiveRestore size={15}/> Restore listing</> : <><Archive size={15}/> Archive listing</>}
      </button>
    </div>
  </>;
}

const eventIcons = { Activity, Note: MessageSquare, Email: Mail, Call: Phone, Meeting: Users };

function Timeline({ events, moreEvents, load }: Pick<PanelProps, "events" | "moreEvents"> & { load: () => void }) {
  return <section className={s.section}>
    <h3>Activity history</h3>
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
    {moreEvents && <button type="button" className={s.button} onClick={load}>Load earlier activity</button>}
  </section>;
}

function LoadingListing() {
  return <div className={s.skeleton} aria-hidden="true">
    <div className={s.nav}><i/><i/><i/></div>
    <div className={s.body}>
      <div className={s.pair}><i/><i/></div>
      <i className={s.planPlaceholder}/>
      <i className={s.sectionPlaceholder}/>
      {checklist.map(step => <div key={step.id}><i/><i/></div>)}
    </div>
  </div>;
}

export function ListingPanel({
  listing, onClose, onSave, onLog, onArchive, people, events, moreEvents, loadEvents,
  files, onAttach, onRemoveFile, onDownloadFile, loading, loadError, onRetry,
}: PanelProps) {
  const { employee } = useCastle();
  const fileCountId = useId();
  const content = useRef<HTMLDivElement>(null);
  const [edits, setDraft] = useState<Draft | null>(null);
  // A missing listing during the first fetch must never initialize a blank edit.
  const ready = !loading && !loadError;
  const draft = edits ?? (ready && !listing ? draftFor(null, employee.id) : null);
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
  const archive = confirm && typeof confirm === "object" ? confirm : null;
  const restoring = archive?.restoring;
  const staleArchive = archive && listing?.version !== archive.version;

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
    const result = listingInputSchema.safeParse(input);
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
    <DialogContent ref={content} className={s.panel} overlayClassName={s.shade} aria-busy={busy || loading}>
      <header className={s.header}>
        <div className={s.eyebrow}>
          <House size={15}/> Listing onboarding
          {ready && listing?.archived && <span>Archived</span>}
          {quickEdit && <small role="status">Saving…</small>}
        </div>
        <DialogTitle className={loading ? s.titlePlaceholder : undefined}>
          {loading ? "Loading listing…" : loadError ? "Unable to open listing" :
            draft ? listing ? "Edit listing" : "New listing" : listing?.name}
        </DialogTitle>
        <DialogDescription className={loading ? s.addressPlaceholder : undefined} role={loadError ? "alert" : undefined}>
          {loading ? "Retrieving the latest property details." : loadError ||
            (draft ? listing ? listing.name : "Only the listing name and address are required."
            : <><MapPin size={15}/>{listing?.address}</>)}
        </DialogDescription>
      </header>
      {loading ? <LoadingListing/> : loadError ? <div className={s.body}>
        <button type="button" className={s.primary} data-retry onClick={onRetry}>Try again</button>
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
          <Paperclip size={15}/> Files <span id={fileCountId} className={s.fileCount}>{files.length}</span>
        </button>
        {!listing.archived && <button type="button" className={s.button} disabled={busy} aria-label="Edit listing"
          onClick={() => { setError(""); setDraft(draftFor(listing, employee.id)); }}>
          <Pencil size={14}/><span>Edit listing</span>
        </button>}
      </div>}
      {stale ? <div className={s.alert} role="alert">This listing changed while you were editing.
        <button type="button" onClick={() => requestExit("reload")}>Reload latest</button>
      </div> : error && !archive && <div className={s.alert} role="alert">{error}</div>}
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
            {view === "files" ? <ListingAttachments files={files} archived={listing.archived} busy={busy}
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
                    <Check size={15}/>{kind === "Note" ? "Add note" : "Log " + kind.toLowerCase()}
                  </button>
                </div>
              </form>}
              <Timeline events={events} moreEvents={moreEvents} load={() => void run(loadEvents)}/>
            </> : <ListingDetails listing={quickEdit ? { ...listing, ...quickEdit } : listing} people={people}
              change={patch => save({ ...listingInput(listing), ...patch }, listing.version, undefined, patch)}
              confirmArchive={() => { setError(""); setConfirm({ version: listing.version, restoring: listing.archived }); }}/>}
          </fieldset>
        </div>}
      </>}
      {confirm && <Dialog open onOpenChange={open => {
        if (!open && !busy) { setConfirm(null); setError(""); }
      }}>
        <DialogContent className={s.confirm}>
          <DialogTitle>{archive ? restoring ? "Restore listing?" : "Archive listing?" : "Discard changes?"}</DialogTitle>
          <DialogDescription>
            {archive ? restoring ? "This listing will return to the active pipeline."
              : "This listing will move to the archive. Its history will be preserved."
              : confirm === "reload" ? "Reloading the latest listing will discard your edits."
              : "Your unsaved changes will be lost."}
            {archive && note.trim() && " Your unsaved note will be discarded."}
          </DialogDescription>
          {staleArchive ? <div role="alert" className={s.alert}>This listing changed. Cancel and review the latest details.</div>
            : archive && error && <div role="alert" className={s.alert}>{error}</div>}
          <div className={s.actions}>
            <button type="button" disabled={busy} className={s.button} onClick={() => { setConfirm(null); setError(""); }}>
              {archive ? "Cancel" : "Keep editing"}
            </button>
            <button type="button" disabled={busy || !!staleArchive} className={s.primary}
              onClick={() => typeof confirm === "object" ? void run(async () => {
                await onArchive();
                exit("close");
              }) : exit(confirm)}>
              {archive ? restoring ? "Confirm restore" : "Confirm archive" : "Discard changes"}
            </button>
          </div>
        </DialogContent>
      </Dialog>}
    </DialogContent>
  </Dialog>;
}
