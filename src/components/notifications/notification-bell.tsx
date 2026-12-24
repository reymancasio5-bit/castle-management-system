"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AtSign, Bell, Check, CheckCheck, ClipboardCheck, Clock3, ListChecks, LoaderCircle, Mail, MailOpen, MessageCircle, Settings, X } from "lucide-react";
import { useMessenger } from "../messenger/context";
import type { Notification } from "@/lib/domain";
import { updatesHash } from "../work/update-data";
import { useCastle } from "../castle-context";
import { plural, visibleNotifications } from "../operations/metrics";
import { useNotificationSync } from "./use-notification-sync";
import { useListingAlerts } from "./use-listing-alerts";
import styles from "./notification-bell.module.css";

const icons = { Assignment: ListChecks, Mention: AtSign, Reminder: Clock3, "Review request": ClipboardCheck };
const batchSize = 20;

function openListing(id: string) {
  window.location.hash = "castle/onboarding/" + encodeURIComponent(id);
}

function newestFirst(a: Notification, b: Notification) {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
  return a.id === b.id ? 0 : a.id > b.id ? -1 : 1;
}

function relativeTime(date: Date, now: number) {
  const minutes = Math.floor((now - date.getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  return date.toLocaleDateString(undefined, {
    month: "short", day: "numeric", year: date.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric",
  });
}

function NotificationRow({ item, now, pending, onToggle, onOpen }: {
  item: Notification; now: number; pending?: Notification | "all"; onToggle: () => void; onOpen: () => void;
}) {
  const Icon = icons[item.kind];
  const saving = pending !== "all" && pending?.id === item.id;
  const date = new Date(item.createdAt);
  const action = item.read ? "Mark as unread" : "Mark as read";
  const text = item.title + " — " + item.body;
  const linked = item.listingId || item.taskId || item.projectId || (item.boardId && item.rowId);
  const content = <>
    <span className={styles.icon} data-kind={item.kind}><Icon size={18} aria-hidden/></span>
    <span className={styles.copy}>
      <strong>{item.title}</strong>
      <span>{item.body}</span>
      <time dateTime={item.createdAt} title={date.toLocaleString()}>{relativeTime(date, now)}</time>
    </span>
  </>;
  return <li className={styles.row} data-unread={!item.read}>
    {linked ? <button className={styles.content} onClick={onOpen}
      aria-label={(item.listingId ? "Open listing " : item.boardId ? "Open board item " : item.taskId ? "Open task " : "Open project ") + text}>{content}</button>
      : <div className={styles.content}>{content}</div>}
    <button className={styles.toggle} title={action} aria-label={action + " — " + text}
      aria-disabled={!!pending} aria-busy={saving}
      onClick={() => { if (!pending) onToggle(); }}>
      {saving ? <LoaderCircle size={16} aria-hidden/> :
        item.read ? <Mail size={16} aria-hidden/> : <MailOpen size={16} aria-hidden/>}
    </button>
  </li>;
}

function NotificationPanel({ id, messages, unread, syncError, markAlerts, close }: {
  id: string; messages: Notification[]; unread: Notification[]; syncError: boolean; close: () => void;
  markAlerts: (item?: Notification) => Promise<void>;
}) {
  const { mutate, openTask, openProject } = useCastle();
  const chat = useMessenger();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [limit, setLimit] = useState(batchSize);
  const [pending, setPending] = useState<Notification | "all">();
  const [now, setNow] = useState(Date.now);
  const panel = useRef<HTMLDivElement>(null);
  const unreadFilter = useRef<HTMLButtonElement>(null);
  const visible = unreadOnly ? unread : messages;

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  async function mark(item?: Notification) {
    setPending(item ?? "all");
    try {
      if (item?.listingId) await markAlerts(item);
      else if (item) await mutate({ type: item.read ? "unreadNotification" : "readNotification", notificationId: item.id });
      else {
        if (unread.some(n => !n.listingId)) await mutate({ type: "readAll" });
        if (unread.some(n => n.listingId)) await markAlerts();
      }
    } catch {
      // WorkspaceApp reports the error and retains the last confirmed read state.
    } finally {
      setPending(undefined);
    }
  }

  function open(item: Notification) {
    close();
    if (item.listingId) openListing(item.listingId);
    else if (item.taskId) openTask(item.taskId);
    else if (item.projectId) openProject(item.projectId);
    else if (item.boardId && item.rowId) window.location.assign(updatesHash("standalone",item.rowId,item.updateId,item.boardId));
    if (!item.read) void mark(item);
  }

  return <div id={id} className={styles.panel} ref={panel} role="dialog" aria-label="Notifications" tabIndex={-1}>
    <div className={styles.heading}>
      <h2>Notifications</h2>
      <button aria-label="Notification settings" title="Notification Settings"
        onClick={() => { close(); window.location.hash = "castle/settings/notifications"; }}>
        <Settings size={17} aria-hidden/>
      </button>
      <button aria-label="Close notifications" title="Close" onClick={close}><X size={19} aria-hidden/></button>
    </div>
    <div className={styles.toolbar}>
      <div className={styles.filters} role="group" aria-label="Filter notifications">
        {[false, true].map(filter => <button key={String(filter)} ref={filter ? unreadFilter : undefined} aria-pressed={unreadOnly === filter}
          onClick={() => { setUnreadOnly(filter); setLimit(batchSize); }}>
          {filter ? "Unread" : "All"}
          {filter && unread.length > 0 && <span aria-hidden>{unread.length}</span>}
        </button>)}
      </div>
      <button className={styles.markAll} aria-disabled={!unread.length || !!pending} aria-busy={pending === "all"}
        onClick={() => { if (unread.length && !pending) void mark(); }}>
        {pending === "all" ? <LoaderCircle size={16} aria-hidden/> : <CheckCheck size={16} aria-hidden/>}Mark All As Read
      </button>
    </div>
    <div key={String(unreadOnly)} className={styles.list} aria-busy={!!pending}>
      {!!chat?.unread && <button className={styles.chatLink} onClick={() => {
        close();
        const unmuted = chat.conversations.filter(c => c.unread && !c.muted && !c.archived);
        chat.open(unmuted.length === 1 ? unmuted[0].id : "", true);
      }}><MessageCircle size={17}/>{plural(chat.unread, "unread message")}</button>}
      {syncError && <p className={styles.warning} role="status">Couldn’t check for new notifications. Showing saved activity.</p>}
      {visible.length ? <>
        <ul>{visible.slice(0, limit).map(item => <NotificationRow key={item.id} item={item} now={now} pending={pending}
          onToggle={() => {
            // This row will leave the filtered list when the write succeeds.
            if (unreadOnly) unreadFilter.current?.focus({ preventScroll: true });
            void mark(item);
          }} onOpen={() => open(item)}/>)}</ul>
        {visible.length > limit && <button className={styles.more} onClick={() => setLimit(limit + batchSize)}>Show More</button>}
      </> : <div className={styles.empty} role="status">
        <span>{unreadOnly ? <Check size={23}/> : <Bell size={22}/>}</span>
        <strong>{chat?.unread ? "No Other Notifications" : unreadOnly ? "You’re all caught up." : "No Notifications Yet"}</strong>
        <p>{unreadOnly ? "You’ve read all your work notifications." : "Assignments, mentions, reminders and review requests will appear here."}</p>
      </div>}
    </div>
  </div>;
}

export function NotificationBell() {
  const { workspace, employee, localAuth } = useCastle();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const { alerts, mark: markAlerts, isError: alertsError } = useListingAlerts(open);
  const regular = useMemo(() => visibleNotifications(workspace, employee).sort(newestFirst), [workspace, employee]);
  const messages = useMemo(() => [...regular, ...alerts].sort(newestFirst), [regular, alerts]);
  const unread = useMemo(() => messages.filter(item => !item.read), [messages]);
  const count = unread.length;
  const syncError = useNotificationSync(localAuth, open, {
    viewerId: employee.id, unread: regular.filter(n => !n.read).length, total: regular.length, latestId: regular[0]?.id ?? null,
    accessRevision: employee.accessRevision,
  });

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    function changePage() {
      const legacy = window.location.hash === "#castle/inbox";
      if (legacy) window.history.replaceState(window.history.state, "", "#castle/dashboard");
      setOpen(legacy);
    }
    if (window.location.hash === "#castle/inbox") changePage();
    window.addEventListener("hashchange", changePage);
    return () => window.removeEventListener("hashchange", changePage);
  }, []);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return <div ref={anchor} className={styles.anchor}>
    <button ref={trigger} className={styles.trigger} title="Notifications" aria-expanded={open}
      aria-haspopup="dialog" aria-controls={open ? id : undefined}
      aria-label={"Open notifications" + (count ? ", " + plural(count, "unread notification") : "")}
      onClick={() => setOpen(!open)}>
      <Bell size={20} aria-hidden/>
      {count > 0 && <span className={styles.badge} aria-hidden>{count > 99 ? "99+" : count}</span>}
    </button>
    <span className="sr-only" role="status">{plural(count, "unread notification")}</span>
    {open && <NotificationPanel id={id} messages={messages} unread={unread} syncError={syncError || alertsError}
      markAlerts={markAlerts} close={close}/>}
  </div>;
}
