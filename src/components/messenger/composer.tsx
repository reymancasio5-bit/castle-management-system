"use client";

import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, ImagePlus, LoaderCircle, Paperclip, Pencil, Reply, Send, X } from "lucide-react";
import { chatBodyLimit, chatFileBytes, chatFileCount, type ChatContact, type ChatMessage } from "@/lib/messenger";
import { validateListingFiles } from "@/lib/listing-files";
import { PendingFiles } from "./attachments";
import { EmojiButton } from "./emoji";
import styles from "./composer.module.css";

interface Props {
  viewerId: string; conversationId: string; contacts: ChatContact[];
  reply?: ChatMessage; edit?: ChatMessage;
  onCancel: () => void;
  onSend: (body: string, files: File[]) => Promise<void>;
  onTyping: () => void;
}

// One transient draft per account and conversation, shared by the dock and
// full view. A pending send can finish after either view has unmounted.
type Draft = { body: string; files: File[]; pending?: boolean; error?: string };
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}
function store(key: string, draft?: Draft) {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  for (const notify of listeners) notify();
}

export function Composer(props: Props) {
  const key = JSON.stringify([props.viewerId, props.conversationId, props.edit?.id]);
  return <Editor {...props} key={key} draftKey={key}/>;
}

function Editor({ viewerId, draftKey, contacts, reply, edit, onSend, onTyping, onCancel }: Props & { draftKey: string }) {
  const saved = useSyncExternalStore(subscribe, () => drafts.get(draftKey), () => undefined);
  const draft = saved ?? { body: edit?.body ?? "", files: [] };
  const { body, files, pending = false, error } = draft;
  const [dragging, setDragging] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const docs = useRef<HTMLInputElement>(null);
  const hint = useId();
  const editId = edit?.id, replyId = reply?.id;
  const sender = reply?.senderId === viewerId ? "yourself" : contacts.find(person => person.id === reply?.senderId)?.name;
  const remaining = chatBodyLimit - body.length;
  const canSend = !pending && remaining >= 0 && (!!body.trim() || (!edit && files.length > 0));

  useLayoutEffect(() => {
    const field = text.current;
    if (!field) return;
    function resize() {
      if (!field) return;
      field.style.height = "0px";
      field.style.height = field.scrollHeight + "px";
    }
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [body, files.length]);

  useLayoutEffect(() => {
    if (editId || replyId) text.current?.focus({ preventScroll: true });
  }, [editId, replyId]);

  function change(next: string) {
    store(draftKey, edit || next || files.length ? { body: next, files } : undefined);
    if (!edit && next.trim()) onTyping();
  }
  function insert(glyph: string) {
    const field = text.current;
    if (!field || pending) return;
    const { selectionStart: start, selectionEnd: end } = field;
    change(body.slice(0, start) + glyph + body.slice(end));
    requestAnimationFrame(() => {
      field.focus({ preventScroll: true });
      field.setSelectionRange(start + glyph.length, start + glyph.length);
    });
  }
  function attach(selected: FileList | null) {
    if (!selected?.length || edit || pending) return;
    const next = [...files, ...Array.from(selected)];
    try {
      if (next.length > chatFileCount || next.reduce((sum, file) => sum + file.size, 0) > chatFileBytes) {
        throw new Error("Choose up to " + chatFileCount + " files totaling 4 MiB or less.");
      }
      validateListingFiles(next);
      store(draftKey, { body, files: next });
      text.current?.focus({ preventScroll: true });
    } catch (cause) {
      store(draftKey, { ...draft, error: cause instanceof Error ? cause.message : "Unable to attach these files." });
    }
  }
  function cancel() {
    if (edit) store(draftKey);
    onCancel();
    text.current?.focus({ preventScroll: true });
  }
  async function send() {
    if (!canSend || drafts.get(draftKey)?.pending) return;
    store(draftKey, { body, files, pending: true });
    try {
      await onSend(body.trim(), files);
      store(draftKey);
      text.current?.focus({ preventScroll: true });
    } catch (cause) {
      store(draftKey, { body, files, error: cause instanceof Error ? cause.message : "Message could not be sent. Try again." });
    }
  }
  const sendLabel = edit ? "Save changes" : "Send message";
  return <form className={styles.composer} aria-label="Message composer" aria-busy={pending}
    onSubmit={event => { event.preventDefault(); void send(); }}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = pending || edit ? "none" : "copy";
      if (!pending && !edit) setDragging(true);
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={event => {
      event.preventDefault();
      setDragging(false);
      attach(event.dataTransfer.files);
    }}>
    <span className="sr-only" id={hint}>Enter to send, Shift+Enter for a new line.</span>
    {(edit || reply) && <div className={styles.context}>
      {edit ? <Pencil size={16}/> : <Reply size={18}/>}
      <div><strong>{edit ? "Editing message" : "Replying to " + (sender ?? "a member")}</strong>
        {reply && <span>{reply.deleted ? "Message deleted" : reply.body || reply.files[0]?.name || "Attachment"}</span>}
      </div>
      <button type="button" className={styles.tool} aria-label={edit ? "Cancel edit" : "Cancel reply"}
        disabled={pending} onClick={cancel}><X size={17}/></button>
    </div>}
    {!!files.length && <PendingFiles files={files} disabled={pending}
      remove={index => store(draftKey, { body, files: files.filter((_, i) => i !== index) })}/>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.row}>
      {!edit && <>
        <input hidden type="file" ref={photos} multiple aria-label="Choose photos" accept="image/jpeg,image/png,image/gif,image/webp"
          onChange={event => { attach(event.target.files); event.target.value = ""; }}/>
        <input hidden type="file" ref={docs} multiple aria-label="Choose files"
          onChange={event => { attach(event.target.files); event.target.value = ""; }}/>
        <button type="button" className={styles.tool} aria-label="Attach files" title="Attach files" disabled={pending}
          onClick={() => docs.current?.click()}><Paperclip size={20}/></button>
        <button type="button" className={styles.tool} aria-label="Add photos" title="Add photos" disabled={pending}
          onClick={() => photos.current?.click()}><ImagePlus size={21}/></button>
      </>}
      <div className={styles.field}>
        <textarea ref={text} rows={1} aria-label={edit ? "Edit message" : "Message"} aria-describedby={hint}
          placeholder="Message…" value={body} readOnly={pending} onChange={event => change(event.target.value)}
          onPaste={event => {
            if (!event.clipboardData.files.length) return;
            event.preventDefault();
            attach(event.clipboardData.files);
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); }
            if (event.key === "Escape" && !pending && (edit || reply)) { event.preventDefault(); event.stopPropagation(); cancel(); }
          }}/>
        <EmojiButton onSelect={insert} className={styles.tool} disabled={pending}/>
      </div>
      <button type="submit" disabled={!canSend} className={styles.send} aria-label={sendLabel} title={sendLabel}>
        {pending ? <LoaderCircle className={styles.spinner} size={18}/> : edit ? <Check size={20}/> : <Send size={17}/>}
      </button>
    </div>
    {remaining < 250 && <small role="status" className={remaining < 0 ? styles.error : styles.count}>
      {remaining < 0 ? "Remove " + (-remaining) + " characters to send." : remaining + " characters left"}
    </small>}
    {dragging && <div className={styles.drop}>Drop files here</div>}
  </form>;
}
