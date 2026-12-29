import { useEffect, useId, useRef, useState } from "react";
import { Download, ExternalLink, FileText, ImageIcon, Link2, Paperclip, Sparkles, Trash2, Upload, X } from "lucide-react";
import { AttachmentLinkInput } from "@/components/attachment-link-input";
import { useCastle } from "@/components/castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatDay } from "@/components/work/work-logic";
import { attachmentAnalysisIssue } from "@/lib/ai";
import { analyzeAttachment } from "@/lib/ai-client";
import { CastleError } from "@/lib/domain";
import { listingUploadBytes, listingUploadCount, validateListingFiles, type ListingFile } from "@/lib/listing-files";
import type { ListingInput } from "@/lib/onboarding";
import { hasPage } from "@/lib/page-access";
import { analysisKey, readAnalysis, saveAnalysis, type AnalysisResult } from "./analysis-cache";
import s from "./listing-panel.module.css";

function fileSize(bytes: number) {
  if (bytes < 1024) return bytes === 1 ? "1 byte" : bytes + " bytes";
  const unit = bytes < 1024 * 1024 ? "KiB" : "MiB";
  return (bytes / (unit === "KiB" ? 1024 : 1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " " + unit;
}

function FileIcon({ name }: { name: string }) {
  const Icon = /\.(png|webp|jpe?g|gif|avif|heic)$/i.test(name) ? ImageIcon : FileText;
  return <span className={s.fileIcon} aria-hidden="true"><Icon size={17}/></span>;
}

type Links = NonNullable<ListingInput["attachmentLinks"]>;

export function ListingLinks({ links = [], change, disabled, onEditingChange }: {
  links?: Links; change?: (links: Links) => void; disabled: boolean;
  onEditingChange?: (editing: boolean) => void;
}) {
  return <>
    {change && (links.length < listingUploadCount
      ? <AttachmentLinkInput disabled={disabled} onEditingChange={onEditingChange} onAdd={link => change([...links, link])}/>
      : <p className={s.hint}>Remove a link before adding another.</p>)}
    {!!links.length && <ul className={s.files} aria-label="Attached links">
      {links.map(({name, url}, index) => <li key={index}>
        <span className={s.fileIcon}><Link2 size={17} aria-hidden/></span>
        <div>
          <a href={url} target="_blank" rel="noopener noreferrer" title={url}>
            <bdi>{name}</bdi><ExternalLink size={13} aria-hidden/>
          </a>
          <small>{new URL(url).hostname}</small>
        </div>
        {change && <button type="button" disabled={disabled} aria-label={"Remove " + name}
          onClick={() => change(links.filter((_, i) => i !== index))}><X size={16}/></button>}
      </li>)}
    </ul>}
  </>;
}

// In the editor, selections accumulate until the listing is saved. In the
// Files view each selection is an independent upload.
export function AttachmentPicker({ pending, choose, disabled }: {
  pending?: File[]; choose: (files: File[]) => void; disabled: boolean;
}) {
  const instructions = useId();
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  function select(selection: FileList | null) {
    if (disabled || !selection?.length) return;
    const next = [...(pending ?? []), ...Array.from(selection)];
    try { validateListingFiles(next); }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : "Choose different files and try again.");
      return;
    }
    setError("");
    choose(next);
  }

  return <>
    <label className={s.drop} data-dragging={dragging} data-disabled={disabled}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? "none" : "copy";
        setDragging(!disabled);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => {
        event.preventDefault();
        setDragging(false);
        select(event.dataTransfer.files);
      }}>
      <input type="file" multiple aria-label="Attach files" aria-describedby={instructions} disabled={disabled}
        onChange={event => { select(event.currentTarget.files); event.currentTarget.value = ""; }}/>
      <Upload size={19} aria-hidden="true"/>
      <span>
        <strong>{dragging ? "Drop Files Here" : "Choose files or drag them here"}</strong>
        <small id={instructions}>
          Up to {listingUploadCount} files and {fileSize(listingUploadBytes)} total per upload.
          {pending && " Files upload when you save."}
        </small>
      </span>
    </label>
    {error && <p className={s.fileError} role="alert">{error}</p>}
    {!!pending?.length && <>
      <p role="status" className={s.hint}>
        {pending.length} {pending.length === 1 ? "file" : "files"} ready to upload · {fileSize(pending.reduce((total, file) => total + file.size, 0))}
      </p>
      <ul className={s.files} aria-label="Pending attachments">
        {pending.map((file, index) => <li key={index}>
          <FileIcon name={file.name}/>
          <div><strong><bdi>{file.name}</bdi></strong><small>{fileSize(file.size)}</small></div>
          <button type="button" aria-label={"Remove " + file.name} title="Remove From Selection"
            onClick={() => { setError(""); choose(pending.filter((_, i) => i !== index)); }}>
            <X size={16}/>
          </button>
        </li>)}
      </ul>
    </>}
  </>;
}

type Analysis = { result?: AnalysisResult; loading?: boolean; hidden?: boolean; error?: string };

function AttachmentAnalysis({ listingId, fileId, cacheKey, description }: {
  listingId: string; fileId: string; cacheKey: string; description: string;
}) {
  const [{ result, loading, hidden, error }, setAnalysis] = useState<Analysis>(() => ({ result: readAnalysis(cacheKey) }));
  const request = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  function dismiss() {
    request.current?.abort();
    request.current = null;
    setAnalysis({ result, hidden: !loading });
  }

  async function analyze() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    trigger.current?.focus({ preventScroll: true });
    setAnalysis({ result, loading: true });
    try {
      const text = await analyzeAttachment(listingId, fileId, controller.signal);
      if (!controller.signal.aborted) setAnalysis({ result: saveAnalysis(cacheKey, text) });
    } catch (error) {
      if (controller.signal.aborted) return;
      const text = error instanceof CastleError ? error.message : "Unable to analyze this file. Please try again.";
      setAnalysis({ result, error: text });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  const open = !hidden && !!(result || loading || error);
  const closeLabel = loading ? "Cancel analysis" : "Dismiss analysis";
  return <div className={s.fileAnalysis} role={open ? "region" : undefined} aria-label={open ? "AI Analysis" : undefined}>
    <div className={s.analysisHeader}>
      {open && <strong><Sparkles size={14} aria-hidden/>AI Analysis</strong>}
      {open && result && !loading && <button type="button" className={s.generateAnalysis}
        onClick={analyze} aria-describedby={description}>Generate</button>}
      <button type="button" ref={trigger} className={open ? s.dismissAnalysis : s.analyzeFile}
        aria-describedby={open ? undefined : description} aria-label={open ? closeLabel : undefined}
        title={open ? closeLabel : undefined} onClick={open ? dismiss : result ? () => setAnalysis({ result }) : analyze}>
        {open ? <X size={16} aria-hidden/> : <><Sparkles size={14} aria-hidden/>{result ? "Show analysis" : "Analyze with AI"}</>}
      </button>
    </div>
    {loading && <p role="status" className={s.hint}>Analyzing file…</p>}
    {error && <p role="alert" className={s.fileError}>{error}</p>}
    {open && result && <>
      <p role="status">{result.text}</p>
      <small><time dateTime={result.generatedOn}>Generated {formatDay(result.generatedOn)}</time>
        {!result.persisted && " · Couldn’t save this analysis in your browser."}</small>
    </>}
    {error && !result && <button type="button" className={s.analyzeFile}
      onClick={analyze} aria-describedby={description}>Retry analysis</button>}
  </div>;
}

export function ListingAttachments({ listingId, files, links, changeLinks, archived, busy, attach, remove, download }: {
  listingId: string; files: ListingFile[]; archived: boolean; busy: boolean;
  links?: Links; changeLinks: (links: Links) => void;
  attach: (files: File[]) => Promise<void>; remove: (id: string) => Promise<void>;
  download: (file: ListingFile) => Promise<void>;
}) {
  const { localAuth, employee, mode } = useCastle();
  const canAnalyze = localAuth && hasPage(employee, "assistant") && hasPage(employee, "onboarding");
  const notice = useId();
  const [removing, setRemoving] = useState<string>();
  const [progress, setProgress] = useState("");
  const target = !archived && !busy && files.find(file => file.id === removing);
  async function perform(action: string, operation: () => Promise<void>) {
    setProgress(action);
    try { await operation(); }
    finally { setProgress(""); }
  }
  return <section className={s.section}>
    <div className={s.row}>
      <h3>Listing Files</h3>
      {progress ? <span className={s.count} role="status">{progress}</span>
        : !!files.length && <span className={s.hint}>{fileSize(files.reduce((total, file) => total + file.size, 0))} total</span>}
    </div>
    {archived ? <p className={s.hint}>Restore this listing to add or remove files.</p>
      : <AttachmentPicker disabled={busy} choose={selection => void perform("Uploading…", () => attach(selection))}/>}
    <ListingLinks links={links} change={archived ? undefined : changeLinks} disabled={busy}/>
    {canAnalyze && files.some(file => !attachmentAnalysisIssue(file)) && <p id={notice} className={s.hint}>
      Analysis sends the selected file to OpenAI along with a listing status summary. This browser saves the result. Avoid sensitive files.
    </p>}
    {!files.length && !links?.length && <p className={s.noFiles}><Paperclip size={17}/> No files attached.</p>}
    {!!files.length && <ul className={s.files} aria-label="Listing files">
        {files.map(file => {
          const date = new Date(file.createdAt);
          const issue = canAnalyze && attachmentAnalysisIssue(file);
          const nameId = notice + file.id;
          const cacheKey = analysisKey(mode, employee.id, listingId, file.id);
          return <li key={file.id}>
            <FileIcon name={file.name}/>
            <div>
              <strong id={nameId}><bdi>{file.name}</bdi></strong>
              <small>{fileSize(file.size)} · {file.actorName} · <time dateTime={file.createdAt} title={date.toLocaleString()}>
                {date.toLocaleDateString(undefined, { dateStyle: "medium" })}
              </time></small>
              {issue && <small>{issue}</small>}
            </div>
            <button type="button" aria-label={"Download " + file.name} title="Download File"
              onClick={() => void perform("Downloading…", () => download(file))}><Download size={16}/></button>
            {!archived && <button type="button" aria-label={"Remove " + file.name} title="Remove File"
              onClick={() => setRemoving(file.id)}><Trash2 size={16}/></button>}
            {canAnalyze && !issue && !(removing === file.id && busy) &&
              <AttachmentAnalysis key={cacheKey} cacheKey={cacheKey} listingId={listingId}
                fileId={file.id} description={nameId + " " + notice}/>}
          </li>;
        })}
      </ul>}
    {target && <Dialog open onOpenChange={open => { if (!open) setRemoving(undefined); }}>
      <DialogContent className={s.confirm}>
        <DialogTitle>Remove file?</DialogTitle>
        <DialogDescription>
          <bdi>{target.name}</bdi> will be permanently removed from this listing.
        </DialogDescription>
        <div className={s.actions}>
          <button type="button" className={s.button} onClick={() => setRemoving(undefined)}>Cancel</button>
          <button type="button" className={s.removeFile} onClick={() => {
            void perform("Removing file…", () => remove(target.id)).finally(() => setRemoving(undefined));
          }}>Remove File</button>
        </div>
      </DialogContent>
    </Dialog>}
  </section>;
}
