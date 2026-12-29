"use client";

import { useRef, useState } from "react";
import { Download, ExternalLink, FileText, Link2, Paperclip, X } from "lucide-react";
import type { Attachment } from "@/lib/domain";
import { fileSelectionError, useFileTransfer, type AttachmentCommand } from "@/lib/update-files";
import { useCastle } from "./castle-context";
import { AttachmentLinkInput, type AttachmentLink } from "./attachment-link-input";
import s from "./attachment-field.module.css";

export function useAttachments() {
  const { mode, localAuth, notify } = useCastle();
  const { commit } = useFileTransfer();
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState<AttachmentLink[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [editingLink, setEditingLink] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const saving = useRef(false);

  function choose(selection: FileList | null) {
    if (!selection?.length || saving.current) return;
    const next = files.concat(Array.from(selection));
    const issue = fileSelectionError(next);
    setError(issue);
    if (!issue) setFiles(next);
  }
  function addLink(link: AttachmentLink) {
    if (links.length >= 20) return setError("Add up to 20 links at a time.");
    if (links.some(item => item.url === link.url)) return setError("This link is already in your selection.");
    setError("");
    setLinks([...links, link]);
  }
  function clear() {
    setFiles([]);
    setLinks([]);
    setRemoved([]);
    setEditingLink(false);
    setResetKey(key => key + 1);
    setError("");
  }
  async function save(command: AttachmentCommand, message?: string) {
    if (saving.current) return false;
    if (editingLink) {
      setError("Choose Add link or cancel the link before saving.");
      return false;
    }
    saving.current = true;
    setPending(true);
    setError("");
    try {
      await commit({ ...command, ...(links.length && { attachmentLinks: links }),
        ...(removed.length && { removeAttachmentIds: removed }) }, files);
      clear();
      if (message) notify(message);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The changes could not be saved.");
      return false;
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return {
    available: mode === "demo" || localAuth, files, links, removed, error, pending, editingLink, resetKey,
    count: files.length + links.length, save, clear, choose, addLink, setEditingLink,
    removeFile(index: number) { setFiles(files.filter((_, i) => i !== index)); setError(""); },
    removeLink(index: number) { setLinks(links.filter((_, i) => i !== index)); setError(""); },
    removeSaved(id: string) { setRemoved([...removed, id]); setError(""); },
  };
}

type Draft = ReturnType<typeof useAttachments>;

function Remove({ name, onClick, disabled }: { name: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className={s.remove} aria-label={"Remove " + name} disabled={disabled}
    onClick={onClick}><X size={15}/></button>;
}

export function SavedAttachments({ files, onRemove, disabled, list }: {
  files?: Attachment[]; onRemove?: (id: string) => void; disabled?: boolean; list?: boolean;
}) {
  const { download } = useFileTransfer();
  const [error, setError] = useState("");
  if (!files?.length) return null;
  return <div className={s.items} data-list={list}>
    {files.map((file, index) => {
      const meta = file.url ? new URL(file.url).hostname : file.size;
      const label = <span><bdi>{file.name}</bdi>{(file.url || list) && <small>{meta}
        {list && file.createdAt && " · " + new Date(file.createdAt).toLocaleDateString()}</small>}</span>;
      return <div key={file.id + index} className={s.item}>
        {file.url ? <a className={s.open} href={file.url} title={file.url} target="_blank" rel="noopener noreferrer">
          <Link2 size={16}/>{label}<ExternalLink size={14}/>
        </a> : <button type="button" className={s.open} disabled={!file.downloadable}
          title={file.downloadable ? "Download " + file.name : "File name only"} onClick={async () => {
            setError("");
            try { await download(file); }
            catch (cause) { setError(cause instanceof Error ? cause.message : "Download failed."); }
          }}>
          <FileText size={16}/>{label}{file.downloadable && <Download size={14}/>}
        </button>}
        {onRemove && <Remove name={file.name} disabled={disabled} onClick={() => onRemove(file.id)}/>}
      </div>;
    })}
    {error && <span className={s.error} role="alert">{error}</span>}
  </div>;
}

export function PendingAttachments({ draft }: { draft: Draft }) {
  if (!draft.count) return null;
  return <div className={s.items} role="group" aria-label="Pending attachments">
    {draft.files.map((file, i) => <div className={s.item} key={i}>
      <span className={s.open}><Paperclip size={15}/><bdi title={file.name}>{file.name}</bdi></span>
      <Remove name={file.name} disabled={draft.pending} onClick={() => draft.removeFile(i)}/>
    </div>)}
    {draft.links.map((link, i) => <div className={s.item} key={link.url}>
      <a className={s.open} href={link.url} title={link.url} target="_blank" rel="noopener noreferrer">
        <Link2 size={15}/><bdi>{link.name}</bdi><ExternalLink size={14}/>
      </a>
      <Remove name={link.name} disabled={draft.pending} onClick={() => draft.removeLink(i)}/>
    </div>)}
  </div>;
}

export function AttachmentField({ draft, saved, readOnly }: {
  draft: Draft; saved?: Attachment[]; readOnly?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { mode } = useCastle();
  const [dragging, setDragging] = useState(false);
  if (!draft.available || readOnly) return <SavedAttachments files={saved}/>;
  return <div className={s.field} role="group" aria-label="Attachments" data-dragging={dragging}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDragging(!draft.pending);
    }}
    onDragLeave={() => setDragging(false)}
    onDrop={event => {
      event.preventDefault();
      setDragging(false);
      draft.choose(event.dataTransfer.files);
    }}>
    <div className={s.tools}>
      <input type="file" multiple hidden ref={input} disabled={draft.pending} aria-label="Attach files"
        onChange={event => { draft.choose(event.target.files); event.target.value = ""; }}/>
      <button type="button" className={s.action} disabled={draft.pending} onClick={() => input.current?.click()}>
        <Paperclip size={16} aria-hidden/>Attach files
      </button>
      <AttachmentLinkInput key={draft.resetKey} disabled={draft.pending} onAdd={draft.addLink} onEditingChange={draft.setEditingLink}/>
    </div>
    <small className={s.hint}>{dragging ? "Drop files here" : "Drop any file type here · Up to 20 files, 10 MiB total"}
      {mode === "demo" && " · Saved in this browser"}</small>
    <SavedAttachments files={saved?.filter(file => !draft.removed.includes(file.id))}
      disabled={draft.pending} onRemove={draft.removeSaved}/>
    <PendingAttachments draft={draft}/>
  </div>;
}
