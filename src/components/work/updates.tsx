"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownWideNarrow, ArrowUpWideNarrow, ArrowUpRight, Check, ChevronDown, Clock3, Files, Link2, Mail,
  Maximize2, MessageCircleHeart, MessagesSquare, Minimize2, Plus, X,
} from "lucide-react";
import { hasMention } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { useCastle } from "../castle-context";
import { AttachmentField, SavedAttachments, useAttachments } from "../attachment-field";
import { Drawer, Empty } from "./elements";
import { useWorkMutation } from "./mutations";
import { TaskActions, TaskInfo, type TaskSection } from "./task-controls";
import { TaskForm } from "./task-form";
import { updateFeed, updateTarget, updatesHash, type Feed } from "./update-data";
import { Initials, sharedMessage, UpdateComposer, type ComposerHandle } from "./update-composer";
import { emailLink, Options, Timestamp, UpdateCard, updateLink } from "./update-card";
import s from "./updates.module.css";

type PanelProps = { rowId: string; updateId?: string; onClose: () => void };
type ConversationProps = { feed: Feed; updateId?: string; onClose: () => void };

export function TaskUpdatesPanel({rowId,updateId,onClose}: PanelProps) {
  const {workspace, employee} = useCastle();
  const feed = useMemo(()=>updateFeed(workspace,employee,"tasks",rowId),[workspace,employee,rowId]);
  if (!feed) return <Drawer label="updates" title="Updates Unavailable" onClose={onClose}>
    <Empty title="This task is no longer available."/>
  </Drawer>;
  return <TaskConversation key={JSON.stringify([employee.id,rowId])} feed={feed} updateId={updateId} onClose={onClose}/>;
}

function TaskConversation({feed,updateId,onClose}: ConversationProps) {
  const {header,body,className} = useUpdateControls(feed,updateId);
  return <Drawer label="updates" title={feed.title} onClose={onClose} renderHeader={header} className={className}>
    {body}
  </Drawer>;
}

export function ProjectUpdatesPanel({rowId,updateId,onClose}: PanelProps) {
  const {workspace, employee} = useCastle();
  const feed = useMemo(()=>updateFeed(workspace,employee,"projects",rowId),[workspace,employee,rowId]);
  if (!feed) return <Drawer label="updates" title="Updates Unavailable" onClose={onClose}>
    <Empty title="This project is no longer available."/>
  </Drawer>;
  return <ProjectConversation key={JSON.stringify([employee.id,rowId])} feed={feed} updateId={updateId} onClose={onClose}/>;
}

function ProjectConversation({feed,updateId,onClose}: ConversationProps) {
  const {header,body,className} = useUpdateControls(feed,updateId);
  return <Drawer label="updates" title={feed.title} onClose={onClose} renderHeader={header} className={className}>
    {body}
  </Drawer>;
}

function ActivityLog({entries, members}: {entries:Feed["activity"]; members:Feed["members"]}) {
  const { workspace } = useCastle();
  return <ol className={s.activity}>
    {entries.map(entry=>{
      const actor = members.find(p=>p.id===entry.actorId) ?? workspace.employees.find(p=>p.id===entry.actorId);
      return <li key={entry.id}><Initials person={actor}/><div>
        <div className={s.who}><strong>{actor?.name ?? "Former member"}</strong><Timestamp value={entry.createdAt}/></div>
        <p>{entry.text}</p>
      </div></li>;
    })}
  </ol>;
}

const tabs = ["Updates","Files","Activity Log"] as const;
type Tab = (typeof tabs)[number];
const filterOptions = {
  Updates: { label: "Filter Updates", options: ["All", "Mine", "Mentions", "With files"] },
  Files: { label: "Filter Files", options: ["All", "Updates", "Board"] },
  "Activity Log": { label: "Filter Activity", options: ["All", "Mine", "Others"] },
};

// Each page mounts its own drawer and calls this hook inside its keyed conversation.
// Changing the viewer or item discards the old drafts, observer, filters and tab.
export function useUpdateControls(feed:Feed,updateId?:string) {
  const {employee, mutate, mode, localAuth, workspace} = useCastle();
  const source = feed.task?.boardSource;
  const board = source && workspace.boards.standalone?.find(b => b.id === source.boardId);
  const item = source && board?.rows.find(row => row.id === source.rowId && !row.archived);
  const [tab, setTab] = useState<Tab>("Updates");
  const [taskSection, setTaskSection] = useState<TaskSection>();
  const [editingTask, setEditingTask] = useState(false);
  const taskMove = useWorkMutation();
  const attachments = useAttachments();
  const [filters, setFilters] = useState({Updates:"All", Files:"All", "Activity Log":"All"});
  const {Updates: filter, Files: fileFilter, "Activity Log": activityFilter} = filters;
  function setFilter(section: Tab, value: string) {
    setFilters(previous=>({...previous, [section]:value}));
  }
  const [oldest, setOldest] = useState(false);
  const [wide,setWide] = useState(false);
  const [copied,setCopied] = useState("");
  const [manual,setManual] = useState("");
  const composer = useRef<ComposerHandle>(null);
  const stream = useRef<HTMLDivElement>(null);
  const timeout = useRef<ReturnType<typeof setTimeout>>(undefined);
  const updates = useMemo(()=>{
    const items = feed.updates.filter(u=>{
      if (filter==="Mine") return u.authorId===employee.id;
      if (filter==="Mentions") return [u,...u.replies].some(item=>hasMention(item.body,employee));
      if (filter==="With files") return [u,...u.replies].some(item=>item.attachments?.length);
      return true;
    });
    return oldest ? items.reverse() : items;
  },[employee,feed,filter,oldest]);
  const files = fileFilter==="All" ? feed.files : feed.files.filter(file=>file.source===fileFilter);
  const activity = activityFilter==="All" ? feed.activity : feed.activity.filter(entry=>
    activityFilter==="Mine" ? entry.actorId===employee.id : entry.actorId!==employee.id
  );

  const markRead = useEffectEvent((updateIds:string[])=>{
    void mutate({type:"seeUpdates",...updateTarget(feed),updateIds}).catch(()=>{});
  });
  // Count only posts that enter the visible feed. Batch intersections so a
  // page of older updates does not issue one workspace write per card.
  useEffect(()=>{
    if (tab!=="Updates" || (!localAuth && mode!=="demo") || !stream.current) return;
    const waiting = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(entries=>{
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.update;
        if (id && entry.isIntersecting) waiting.add(id);
        else if (id) waiting.delete(id);
      }
      if (waiting.size && !timer) timer = setTimeout(()=>{
        if (waiting.size && !document.hidden) markRead([...waiting]);
        waiting.clear();
        timer=undefined;
      },350);
    });
    stream.current.querySelectorAll("[data-unread=true]").forEach(el=>observer.observe(el));
    return ()=>{observer.disconnect();clearTimeout(timer);};
  },[updates,tab,localAuth,mode]);

  useEffect(()=>()=>clearTimeout(timeout.current),[]);
  async function copy(text:string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Copied to clipboard");
      clearTimeout(timeout.current);
      timeout.current=setTimeout(()=>setCopied(""),2000);
    } catch { setManual(text); }
  }
  function write(feedback=false) {
    setTab("Updates");
    setTaskSection(undefined);
    setFilter("Updates","All");
    const prefix = feedback && feed.owner && isActiveMember(feed.owner) && feed.owner.id!==employee.id ? "@"+feed.owner.name+" " : "";
    composer.current?.focus(feedback ? prefix+"Feedback: " : undefined);
  }
  function switchTab(name:Tab, section?:TaskSection) {
    setTab(name);
    setTaskSection(section);
    stream.current?.scrollTo({top:0});
  }
  const header = (id:string,closeButton:ReactNode) => <header className={s.header}>
    {closeButton}
    <h2 id={id} title={feed.title}>{feed.title}</h2>
    <span className={s.divider}/>
    <button className={s.icon} aria-label="Start feedback" title="Give Feedback" onClick={()=>write(true)}><MessageCircleHeart/></button>
    <Options label="More Item Options">
      {feed.task && <TaskActions task={feed.task} pending={taskMove.pending}
        onSection={section=>switchTab("Updates",section)}
        onEdit={()=>setEditingTask(true)}
        onMove={status=>void taskMove.run({type:"updateTask",taskId:feed.rowId,input:{status}},"Task moved to "+status)}/>}
      <button onClick={()=>void copy(updateLink(feed))}><Link2/>Copy Link</button>
      <button onClick={()=>setWide(!wide)}>{wide ? <Minimize2/> : <Maximize2/>}{wide ? "Restore Width" : "Expand Panel"}</button>
    </Options>
  </header>;
  const body = <>
    <div className={s.tabs} aria-label="Item sections">
      {tabs.map(name=><div key={name} className={s.tab} data-active={tab===name}>
        <button aria-pressed={tab===name} onClick={()=>switchTab(name)}>{name}{name==="Updates" && " / "+feed.updates.length}</button>
        {name==="Updates" && <Options label="Sort Updates" alignLeft>
          <button onClick={()=>{switchTab("Updates");setOldest(false);}}><ArrowDownWideNarrow/>Newest First{!oldest && <Check/>}</button>
          <button onClick={()=>{switchTab("Updates");setOldest(true);}}><ArrowUpWideNarrow/>Oldest First{oldest && <Check/>}</button>
        </Options>}
      </div>)}
      <label className={s.filter}>
        <span>{filters[tab]}</span><ChevronDown size={16}/>
        <select aria-label={filterOptions[tab].label} value={filters[tab]} onChange={e=>setFilter(tab,e.target.value)}>
          {filterOptions[tab].options.map(name=><option key={name}>{name}</option>)}
        </select>
      </label>
      <button className={s.icon} aria-label="New update" title="New Update" onClick={()=>write()}><Plus/></button>
    </div>
    {taskMove.error && <p role="alert" className={s.error}>{taskMove.error}</p>}
    {editingTask && feed.task && <TaskForm task={feed.task} onClose={()=>setEditingTask(false)}/>}
    <div className={s.stream} ref={stream}>
      <div hidden={tab!=="Updates"}>
        {board && item && <a className={s.boardSource} href={updatesHash("standalone", item.id, undefined, board.id)}>
          <span>{board.name} · {item.cells.name}</span><ArrowUpRight size={16}/>
        </a>}
        {feed.task && <TaskInfo task={feed.task} section={taskSection} onClose={()=>setTaskSection(undefined)}/>}
        <div className={s.quick}>
          <button onClick={()=>emailLink(feed)} title="Share a link to these updates by email"><Mail/>Share Via Email</button>
          <span className={s.divider}/>
          <button onClick={()=>write(true)}><MessageCircleHeart/>Give Feedback</button>
        </div>
        <UpdateComposer feed={feed} ref={composer} onPosted={()=>{setFilter("Updates","All");setOldest(false);stream.current?.scrollTo({top:0});}}/>
        {updates.map(u=><UpdateCard key={u.id} feed={feed} update={u} highlighted={updateId===u.id} copy={copy}/>)}
        {!updates.length && <div className={s.empty}>
          <MessagesSquare/>
          <strong>{filter==="All" ? "No Updates Yet" : "No Matching Updates"}</strong>
          {filter==="All" ? <span>Post the first update for this {feed.board==="tasks"?"task":feed.board==="projects"?"project":"item"}.</span> :
            <button onClick={()=>setFilter("Updates","All")}>Show All Updates</button>}
        </div>}
      </div>
      {tab==="Files" && attachments.available && <form className={s.shareFiles} onSubmit={async event=>{
        event.preventDefault();
        if (attachments.count && await attachments.save({ type:"postUpdate", ...updateTarget(feed),
          body:sharedMessage(attachments.files.length, attachments.links.length) })) setFilter("Files", "All");
      }}>
        <AttachmentField draft={attachments}/>
        {attachments.error && <p role="alert" className={s.error}>{attachments.error}</p>}
        {!!attachments.count && <div className={s.submit}>
          <button type="button" disabled={attachments.pending} onClick={attachments.clear}>Cancel</button>
          <button type="submit" className={s.primary} disabled={attachments.pending}>
            {attachments.pending ? "Sharing…" : "Share in updates"}
          </button>
        </div>}
      </form>}
      {tab==="Files" && (files.length ? <SavedAttachments files={files} list/> :
        <div className={s.empty}><Files/><strong>{fileFilter==="All" ? "No Files Yet" : "No Matching Files"}</strong>
          {fileFilter==="All" ? <button onClick={()=>write()}>Write An Update</button> :
            <button onClick={()=>setFilter("Files","All")}>Show All Files</button>}
        </div>)}
      {tab==="Activity Log" && (activity.length ? <ActivityLog entries={activity} members={feed.members}/> :
        <div className={s.empty}><Clock3/><strong>{activityFilter==="All" ? "No Activity Yet" : "No Matching Activity"}</strong>
          {activityFilter!=="All" && <button onClick={()=>setFilter("Activity Log","All")}>Show All Activity</button>}
        </div>)}
    </div>
    {copied && <div className={s.notice} role="status"><Check size={16}/>{copied}</div>}
    {manual && <div className={s.notice}><input aria-label="Copy manually" readOnly autoFocus value={manual} onFocus={e=>e.currentTarget.select()}/>
      <button className={s.icon} aria-label="Close copy field" onClick={()=>setManual("")}><X/></button></div>}
  </>;
  return { header, body, className:[s.feed,s.drawer,wide?s.wide:""].join(" ") };
}
