import { useId, useState } from "react";
import { Download, FileText, ImageIcon, Paperclip, Trash2, Upload, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { listingUploadBytes, listingUploadCount, validateListingFiles, type ListingFile } from "@/lib/listing-files";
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
        <strong>{dragging ? "Drop files here" : "Choose files or drag them here"}</strong>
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
          <button type="button" aria-label={"Remove " + file.name} title="Remove from selection"
            onClick={() => { setError(""); choose(pending.filter((_, i) => i !== index)); }}>
            <X size={16}/>
          </button>
        </li>)}
      </ul>
    </>}
  </>;
}

export function ListingAttachments({ files, archived, busy, attach, remove, download }: {
  files: ListingFile[]; archived: boolean; busy: boolean;
  attach: (files: File[]) => Promise<void>; remove: (id: string) => Promise<void>;
  download: (file: ListingFile) => Promise<void>;
}) {
  const [removing, setRemoving] = useState<string>();
  const [progress, setProgress] = useState("");
  const target = !archived && files.find(file => file.id === removing);
  async function perform(action: string, operation: () => Promise<void>) {
    setProgress(action);
    try { await operation(); }
    finally { setProgress(""); }
  }
  return <section className={s.section}>
    <div className={s.row}>
      <h3>Listing files</h3>
      {progress ? <span className={s.count} role="status">{progress}</span>
        : !!files.length && <span className={s.hint}>{fileSize(files.reduce((total, file) => total + file.size, 0))} total</span>}
    </div>
    {archived ? <p className={s.hint}>Restore this listing to add or remove files.</p>
      : <AttachmentPicker disabled={busy} choose={selection => void perform("Uploading…", () => attach(selection))}/>}
    {!files.length ? <p className={s.noFiles}><Paperclip size={17}/> No files attached.</p>
      : <ul className={s.files} aria-label="Listing files">
        {files.map(file => {
          const date = new Date(file.createdAt);
          return <li key={file.id}>
            <FileIcon name={file.name}/>
            <div>
              <strong><bdi>{file.name}</bdi></strong>
              <small>{fileSize(file.size)} · {file.actorName} · <time dateTime={file.createdAt} title={date.toLocaleString()}>
                {date.toLocaleDateString(undefined, { dateStyle: "medium" })}
              </time></small>
            </div>
            <button type="button" aria-label={"Download " + file.name} title="Download file"
              onClick={() => void perform("Downloading…", () => download(file))}><Download size={16}/></button>
            {!archived && <button type="button" aria-label={"Remove " + file.name} title="Remove file"
              onClick={() => setRemoving(file.id)}><Trash2 size={16}/></button>}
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
            setRemoving(undefined);
            void perform("Removing file…", () => remove(target.id));
          }}>Remove file</button>
        </div>
      </DialogContent>
    </Dialog>}
  </section>;
}
