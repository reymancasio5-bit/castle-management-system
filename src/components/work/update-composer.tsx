"use client";

import { useId, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from "react";
import { AtSign, Paperclip, PencilLine, Smile } from "lucide-react";
import { useCastle } from "../castle-context";
import { PendingAttachments, useAttachments } from "../attachment-field";
import { AttachmentLinkInput } from "../attachment-link-input";
import { isActiveMember } from "@/lib/teams";
import { updateTarget, type Feed, type FeedMember } from "./update-data";
import s from "./updates.module.css";

const emoji = ["👍","❤️","🙌","👏","🎉","😊","😂","😮","💡","🚀","✅","👀","🙏","🔥","✨","💪"];
const snippets = [
  ["Progress report", "Completed: \nNext steps: \nBlockers: "],
  ["Request a review", "Could you review this and share your feedback? "],
  ["Decision", "Decision: \nReason: \nNext steps: "],
];
type Picker = "people" | "emoji" | "templates";
export type ComposerHandle = { focus: (prefix?: string) => void };

export function sharedMessage(files: number, links: number) {
  if (!links) return files === 1 ? "Shared a file." : "Shared " + files + " files.";
  if (!files) return links === 1 ? "Shared a link." : "Shared " + links + " links.";
  return "Shared " + (files + links) + " attachments.";
}

export function Initials({ person, fallback }: { person?: FeedMember; fallback?: string }) {
  const hue = (person?.name ?? fallback ?? "").split("").reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360;
  const initials = person?.initials ?? (fallback ? Array.from(fallback)[0].toUpperCase() : "?");
  return <span className={s.initials} aria-hidden="true" style={{backgroundColor:"hsl(" + hue + " 48% 34%)"}}>{initials}</span>;
}

export function UpdateComposer({feed, parentId, ref, onPosted}: {
  feed: Feed; parentId?: string; ref?: Ref<ComposerHandle>; onPosted?: () => void;
}) {
  const { employee } = useCastle();
  const draft = useAttachments();
  const busy = draft.pending;
  const [text, setText] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState<Picker>();
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const listId = useId();
  const people = feed.members.filter(p => isActiveMember(p) && p.name.toLowerCase().includes(query.toLowerCase()));
  const label = parentId ? "Write a reply" : "Write an update";

  function focus(prefix?: string) {
    setExpanded(true);
    setPicker(undefined);
    const next = prefix && !text ? prefix : text;
    setText(next);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.length, next.length);
      input.current?.scrollIntoView({block:"nearest"});
    });
  }
  useImperativeHandle(ref, () => ({focus}));

  function insert(value: string, replace = 0) {
    const el = input.current!;
    const start = Math.max(0, el.selectionStart - replace);
    const add = value.startsWith("@") && start && !/\s/.test(text[start-1]) ? " " + value : value;
    const next = text.slice(0,start) + add + text.slice(el.selectionEnd);
    if (next.length > 8000) return setError("Keep the message under 8,000 characters.");
    setText(next);
    setPicker(undefined);
    el.focus();
    requestAnimationFrame(() => input.current?.setSelectionRange(start + add.length,start + add.length));
  }
  function toggle(which: Picker) {
    setExpanded(true);
    setChoice(0);
    setQuery("");
    setPicker(picker === which ? undefined : which);
  }
  function mention(person: FeedMember) {
    const el = input.current!;
    const typed = text.slice(0, el.selectionStart).endsWith("@" + query);
    insert("@" + person.name + " ", typed ? query.length + 1 : 0);
  }
  function clear() {
    setText("");
    setExpanded(false);
    setPicker(undefined);
    setError("");
    input.current?.blur();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || (!text.trim() && !draft.count)) return;
    setError("");
    if (await draft.save({ type:"postUpdate", ...updateTarget(feed), parentId,
      body:text.trim() || sharedMessage(draft.files.length, draft.links.length) })) {
      clear();
      onPosted?.();
    }
  }
  return <form className={s.composer} data-reply={!!parentId} data-expanded={expanded}
    onSubmit={submit} onBlur={e=>{
      if (e.currentTarget.contains(e.relatedTarget)) return;
      setPicker(undefined);
      if (!text && !draft.count && !error && !draft.error && !draft.editingLink) setExpanded(false);
    }}
    onKeyDown={e=>{
      if (e.key === "Escape" && picker) {
        e.preventDefault(); e.stopPropagation(); setPicker(undefined); input.current?.focus();
      }
    }}>
    <textarea aria-label={label} placeholder={label+" and mention others with @"} rows={1} maxLength={8000}
      ref={input} value={text} disabled={busy} onFocus={()=>setExpanded(true)}
      aria-controls={picker === "people" ? listId : undefined}
      aria-activedescendant={picker === "people" && people.length ? listId + choice : undefined}
      onChange={e=>{
        const value = e.target.value;
        setText(value);
        const word = /(?:^|\s)@([^@\s]*)$/u.exec(value.slice(0,e.target.selectionStart));
        setPicker(word ? "people" : undefined);
        setQuery(word?.[1] ?? "");
        setChoice(0);
      }}
      onKeyDown={e=>{
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault(); e.currentTarget.form?.requestSubmit();
        } else if (picker === "people" && people.length) {
          if (e.key === "Enter" && !e.shiftKey && people[choice]) { e.preventDefault(); mention(people[choice]); }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const index = (choice + (e.key === "ArrowUp" ? -1 : 1) + people.length) % people.length;
            setChoice(index);
            document.getElementById(listId+index)?.scrollIntoView({block:"nearest"});
          }
        }
      }}/>
    <PendingAttachments draft={draft}/>
    {picker === "people" && <div className={s.suggestions} role="listbox" aria-label="Mention a teammate" id={listId}>
      {people.map((p,i)=><button type="button" role="option" aria-selected={choice===i} key={p.id} id={listId+i}
        onMouseDown={e=>e.preventDefault()} onClick={()=>mention(p)}><Initials person={p}/>{p.name}{p.id===employee.id && <small>You</small>}</button>)}
      {!people.length && <span>No Matching Team Members</span>}
    </div>}
    {picker === "emoji" && <div className={s.emoji}>{emoji.map(item=><button type="button" key={item} onClick={()=>insert(item)}>{item}</button>)}</div>}
    {picker === "templates" && <div className={s.suggestions}>{snippets.map(([caption,value])=>
      <button type="button" key={caption} onClick={()=>insert(value)}>{caption}</button>)}</div>}
    {(!parentId || expanded) && <div className={s.tools}>
      <button type="button" className={s.icon} title="Mention A Teammate" aria-label="Mention a teammate" aria-expanded={picker==="people"} disabled={busy} onClick={()=>toggle("people")}><AtSign/></button>
      {draft.available && <><button type="button" className={s.icon} title="Attach Files" aria-label="Attach files" disabled={busy}
        onClick={()=>{setExpanded(true);setPicker(undefined);fileInput.current?.click();}}><Paperclip className={s.clip}/></button>
      <input type="file" multiple hidden ref={fileInput} aria-label="Choose attachments" onChange={e=>{
        draft.choose(e.target.files);
        e.target.value="";
        setError(""); setExpanded(true);
      }}/>
      <AttachmentLinkInput key={draft.resetKey} compact disabled={busy} onEditingChange={draft.setEditingLink}
        onAdd={link=>{ draft.addLink(link); setExpanded(true); }}/></>}
      <button type="button" className={s.icon} title="Add Emoji" aria-label="Add emoji" aria-expanded={picker==="emoji"} disabled={busy} onClick={()=>toggle("emoji")}><Smile/></button>
      <button type="button" className={s.icon} title="Insert A Template" aria-label="Insert a template" aria-expanded={picker==="templates"} disabled={busy} onClick={()=>toggle("templates")}><PencilLine/></button>
      {expanded && <div className={s.submit}>
        <button type="button" disabled={busy} onClick={()=>{ draft.clear(); clear(); }}>Cancel</button>
        <button className={s.primary} disabled={busy || (!text.trim() && !draft.count)} title="Ctrl / ⌘ + Enter">
          {busy ? "Posting…" : parentId ? "Reply" : "Update"}
        </button>
      </div>}
    </div>}
    {(error || draft.error) && <p role="alert" className={s.error}>{error || draft.error}</p>}
  </form>;
}
