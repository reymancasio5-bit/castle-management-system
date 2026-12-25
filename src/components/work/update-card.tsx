"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Copy, Download, Ellipsis, Eye, FileText, Link2, Mail, MessageSquarePlus, Reply, ThumbsUp,
} from "lucide-react";
import type { Attachment } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { useUpdateFiles } from "@/lib/update-files";
import { useCastle } from "../castle-context";
import { useWorkMutation } from "./mutations";
import { Initials, UpdateComposer, type ComposerHandle } from "./update-composer";
import { updatesHash, updateTarget, type Feed, type FeedMember, type Update } from "./update-data";
import s from "./updates.module.css";

export function updateLink(feed: Feed, updateId?: string) {
  const hash = updatesHash(feed.board, feed.rowId, updateId, feed.boardId);
  return window.location.origin + window.location.pathname + hash;
}

export function emailLink(feed: Feed, updateId?: string) {
  window.location.href = "mailto:?subject=" + encodeURIComponent(feed.title) +
    "&body=" + encodeURIComponent(updateLink(feed,updateId));
}

export function Options({label, children, alignLeft}: {label: string; children: ReactNode; alignLeft?: boolean}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <div className={s.options} onBlur={event=>{
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event=>{
    if (event.key === "Escape" && open) {
      event.preventDefault();event.stopPropagation();setOpen(false);trigger.current?.focus();
    }
  }}>
    <button type="button" ref={trigger} aria-label={label} title={label} aria-expanded={open}
      className={s.icon} onClick={()=>setOpen(!open)}><Ellipsis/></button>
    {open && <div className={s.menu} data-left={alignLeft} onClick={()=>setOpen(false)}>{children}</div>}
  </div>;
}

export function FileLinks({files, list=false}: {files?: Attachment[]; list?: boolean}) {
  const { download } = useUpdateFiles();
  const [error,setError] = useState("");
  if (!files?.length) return null;
  return <div className={list ? s.attachments : s.fileList}>
    {files.map((file,i)=><button key={file.id+i} className={s.chip} disabled={!file.downloadable}
      title={file.downloadable ? "Download "+file.name : "File Name Only"}
      onClick={async()=>{
        setError("");
        try { await download(file); } catch (cause) {setError(cause instanceof Error ? cause.message : "Download failed.");}
      }}>
      <FileText size={list ? 20 : 15}/><span>{file.name}{list && <small>{file.size}{file.createdAt && " · "+new Date(file.createdAt).toLocaleDateString()}</small>}</span>
      {file.downloadable && <Download size={15}/>}
    </button>)}
    {error && <p role="alert" className={s.error}>{error}</p>}
  </div>;
}

export function Timestamp({value}: {value:string}) {
  const date = new Date(value);
  const today = new Date();
  const options: Intl.DateTimeFormatOptions = date.toDateString() === today.toDateString()
    ? {hour:"numeric",minute:"2-digit"} : {day:"numeric",month:"short",year:date.getFullYear()!==today.getFullYear()?"numeric":undefined};
  return <time dateTime={value} title={date.toLocaleString()}>{date.toLocaleString(undefined, options)}</time>;
}

type Message = Update["replies"][number];

function AuthorAvatar({message, person}: {message:Message; person?:FeedMember}) {
  if (!person && !message.authorId && !message.authorName) {
    return <span className={s.initials} aria-hidden="true" style={{backgroundColor:"var(--muted)"}}><FileText size={16}/></span>;
  }
  return <Initials person={person} fallback={message.authorName}/>;
}

function Byline({message, person}: {message:Message; person?:FeedMember}) {
  const author = person?.name ?? message.authorName ??
    (message.authorId ? "Former member" : message.parentId ? "Imported Reply" : "Imported Update");
  return <div className={s.who}><strong>{author}</strong>{message.createdAt && <Timestamp value={message.createdAt}/>}</div>;
}

function Body({text, members}: {text:string; members:FeedMember[]}) {
  const names = members.map(p=>p.name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).sort((a,b)=>b.length-a.length);
  const pattern = new RegExp("((?<![\\p{L}\\p{N}_@])@(?:" + names.join("|") + ")(?![\\p{L}\\p{N}_])|https?://[^\\s<>]+)","giu");
  return <p className={s.body}>{text.split(pattern).map((chunk,i)=>{
    if (i%2===0) return chunk;
    return chunk.startsWith("@") ? <span key={i}>{chunk}</span> :
      <a key={i} href={chunk} target="_blank" rel="noreferrer">{chunk}</a>;
  })}</p>;
}

export function UpdateCard({update, feed, highlighted, copy}: {
  update: Update; feed: Feed; highlighted:boolean; copy:(text:string)=>void;
}) {
  const { workspace, employee, mode, localAuth } = useCastle();
  const {run,pending,error} = useWorkMutation();
  const reply = useRef<ComposerHandle>(null);
  const article = useRef<HTMLElement>(null);
  const person = (id?:string) => id ? feed.members.find(p=>p.id===id) ?? workspace.employees.find(p=>p.id===id) : undefined;
  const author = person(update.authorId);
  const liked = update.likedBy?.includes(employee.id);
  const listNames = (ids?:string[]) => ids?.map(id=>person(id)?.name).filter(Boolean).join(", ");
  const reactions = localAuth || mode === "demo";
  const readers = update.seenBy ?? [];
  useEffect(()=>{
    if (highlighted) article.current?.scrollIntoView({block:"center"});
  },[highlighted]);
  return <article className={s.card} ref={article} data-highlight={highlighted} data-update={update.id}
    data-unread={!readers.includes(employee.id)}>
    <div className={s.message}>
      <header className={s.byline}>
        <AuthorAvatar person={author} message={update}/>
        <Byline person={author} message={update}/>
        <div className={s.shortcuts}>
          <button className={s.icon} title="Reply To Author" aria-label="Reply to author"
            onClick={()=>reply.current?.focus(author && isActiveMember(author) && feed.members.some(p=>p.id===author.id)
              ? "@"+author.name+" " : undefined)}><MessageSquarePlus/></button>
          <button className={s.icon} title="Copy Update Link" aria-label="Copy update link" onClick={()=>copy(updateLink(feed,update.id))}><Link2/></button>
          <Options label="Update Actions">
            <button onClick={()=>copy(update.body)}><Copy/>Copy Text</button>
            <button onClick={()=>copy(updateLink(feed,update.id))}><Link2/>Copy Update Link</button>
            <button onClick={()=>emailLink(feed,update.id)}><Mail/>Share Via Email</button>
          </Options>
        </div>
      </header>
      <div className={s.messageText}>
        {update.title && <strong className={s.subject}>{update.title}</strong>}
        <Body text={update.body} members={feed.members}/>
        <FileLinks files={update.attachments}/>
      </div>
      {reactions && <div className={s.views} title={readers.length ? "Seen by "+listNames(readers) : "No Views Yet"}>
        <Eye size={15}/><span aria-label={readers.length+" views"}>{readers.length}</span>
      </div>}
    </div>
    <div className={s.actions}>
      {reactions && <button aria-pressed={!!liked} title={listNames(update.likedBy)} disabled={pending}
        onClick={()=>void run({type:"toggleUpdateLike", ...updateTarget(feed), updateId:update.id})}>
        <ThumbsUp size={17} fill={liked?"currentColor":"none"}/>Like{update.likedBy?.length ? " "+update.likedBy.length : ""}
      </button>}
      <button onClick={()=>reply.current?.focus()}><Reply size={18}/>Reply</button>
    </div>
    {error && <p role="alert" className={s.error}>{error}</p>}
    <div className={s.replies}>
      {update.replies.map(item=><div key={item.id} className={s.reply}>
        <AuthorAvatar person={person(item.authorId)} message={item}/>
        <div className={s.replyText}>
          <Byline person={person(item.authorId)} message={item}/>
          <Body text={item.body} members={feed.members}/>
          <FileLinks files={item.attachments}/>
        </div>
      </div>)}
      <div className={s.reply}><Initials person={employee}/><UpdateComposer feed={feed} parentId={update.id} ref={reply}/></div>
    </div>
  </article>;
}
