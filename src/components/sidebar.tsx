"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BookOpenText, ChartNoAxesColumn, FolderOpen, HousePlus, LayoutDashboard, ListChecks, MessageCircle, MessagesSquare, PanelLeftClose, PanelLeftOpen, Sparkles, TableProperties, UserPlus, Users } from "lucide-react";
import { pageRole } from "@/lib/page-access";
import { useMessenger } from "./messenger/context";
import { canOpenScreen, useCastle, type Screen } from "./castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { WorkspaceHeader } from "./workspace-header";

const workGroups = [
  [{id:"dashboard",label:"Overview",Icon:LayoutDashboard},{id:"work",label:"My Work",Icon:ListChecks},{id:"projects",label:"Projects",Icon:FolderOpen},{id:"board",label:"Board",Icon:TableProperties},{id:"onboarding",label:"Onboarding Team",Icon:HousePlus}],
  [{id:"team",label:"Team",Icon:Users},{id:"messages",label:"Messages",Icon:MessageCircle},{id:"discussions",label:"Discussions",Icon:MessagesSquare},{id:"sop",label:"SOP",Icon:BookOpenText}],
  [{id:"access",label:"User Access",Icon:UserPlus},{id:"assistant",label:"AI Assistant",Icon:Sparkles},{id:"reports",label:"Reports",Icon:ChartNoAxesColumn}],
] as const;

const widthKey = "castle-sidebar-width";
const collapsedKey = "castle-navigation-collapsed";
const minWidth = 220;
const maxWidth = 360;

function setSidebarWidth(width: number | null, save = false) {
  const value = width === null ? null : Math.round(Math.max(minWidth, Math.min(maxWidth, width)));
  document.documentElement.style.setProperty("--sidebar-preference", value === null ? "" : value + "px");
  if (!save) return;
  try {
    if (value === null) localStorage.removeItem(widthKey);
    else localStorage.setItem(widthKey, String(value));
  } catch { /* Resizing still works when browser storage is disabled. */ }
}

function SidebarResizer() {
  const [width, setWidth] = useState(280);
  const drag = useRef<{ id: number; startX: number; startWidth: number; original: string } | null>(null);

  useLayoutEffect(() => {
    const panel = document.getElementById("workspace-navigation")!;
    try {
      const saved = Number(localStorage.getItem(widthKey));
      if (saved >= minWidth && saved <= maxWidth) setSidebarWidth(saved);
    } catch { /* Use the responsive default. */ }
    // Track the actual desktop width, including changes to the responsive default.
    const observer = new ResizeObserver(() => {
      if (panel.offsetWidth) setWidth(panel.offsetWidth);
    });
    observer.observe(panel);
    return () => {
      observer.disconnect();
      setSidebarWidth(null);
    };
  }, []);

  return <div className="sidebar-resizer" role="separator" tabIndex={0}
    aria-label="Resize navigation" aria-orientation="vertical" aria-controls="workspace-navigation"
    aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={width} aria-valuetext={width + " pixels"}
    title="Drag or use the arrow keys to resize navigation. Double-click to reset."
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = {
        id: event.pointerId, startX: event.clientX, startWidth: width,
        original: document.documentElement.style.getPropertyValue("--sidebar-preference"),
      };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start?.id === event.pointerId) setSidebarWidth(start.startWidth + event.clientX - start.startX);
    }}
    onPointerUp={event => {
      const start = drag.current;
      if (start?.id !== event.pointerId || start.startX === event.clientX) return;
      setSidebarWidth(start.startWidth + event.clientX - start.startX, true);
      drag.current = null;
    }}
    onLostPointerCapture={event => {
      if (drag.current?.id !== event.pointerId) return;
      document.documentElement.style.setProperty("--sidebar-preference", drag.current.original);
      drag.current = null;
    }}
    onDoubleClick={() => setSidebarWidth(null, true)}
    onKeyDown={event => {
      const values: Record<string, number | null> = {
        ArrowLeft: width - 10, ArrowRight: width + 10, Home: minWidth, End: maxWidth, Enter: null,
      };
      if (!Object.hasOwn(values, event.key)) return;
      event.preventDefault();
      setSidebarWidth(values[event.key], true);
    }}
  />;
}

function SidebarNavigation({children}: {children: ReactNode}) {
  const nav = useRef<HTMLElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  const motion = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const current = nav.current?.querySelector<HTMLButtonElement>('button[aria-current="page"]') ?? null;
    const from = previous.current;
    if (current === from) return;
    previous.current = current;
    motion.current?.cancel();
    if (!current || !from?.isConnected || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const start = from.getBoundingClientRect();
    const end = current.getBoundingClientRect();
    if (!end.height) return;
    const y = start.top - end.top + (start.height - end.height) / 2;
    const stretch = Math.min(Math.abs(y) / end.height * .35, .85);
    motion.current = current.animate([
      { transform: `translateY(${y}px) scaleY(${start.height / end.height})` },
      { transform: `translateY(${y / 2}px) scale(.97, ${1 + stretch})`, offset: .4 },
      { transform: `translateY(${-Math.sign(y) * 2}px) scale(1, .96)`, offset: .82 },
      { transform: "none" },
    ], { pseudoElement: "::after", duration: 400, easing: "cubic-bezier(.3,.65,.32,1)" });
  });

  return <nav ref={nav} className="side-navigation" aria-label="Castle workspace">{children}</nav>;
}

export function Sidebar({page}:{page:Screen}) {
  const {employee,localAuth,mode,navigate}=useCastle();
  const chat = useMessenger();
  const [mobile,setMobile]=useState(false);
  const [preference, setPreference] = useState<boolean | null>(() => {
    try {
      const saved = localStorage.getItem(collapsedKey);
      if (saved === "true" || saved === "false") return saved === "true";
    } catch { /* Storage may be disabled. */ }
    return null;
  });
  const collapsed = preference ?? page === "board";
  const toggleLabel = collapsed ? "Expand navigation" : "Collapse navigation";
  function toggleNavigation() {
    setPreference(!collapsed);
    try {
      localStorage.setItem(collapsedKey, String(!collapsed));
    } catch { /* Keep the preference for this session. */ }
  }
  function go(pageId:Screen) {
    setMobile(false);
    navigate(pageId);
  }
  const logo = <Image className="castle-logo" src="/images/castle-logo.webp" alt="Castle 城堡短租" width={768} height={394} priority/>;
  const navContent=<>
    <SidebarNavigation>
      {workGroups.map((group,i)=><div className="nav-group" key={i}>
        {group.filter(({id})=>canOpenScreen(id,employee,localAuth,mode)).map(({id,label,Icon})=>{
          const name = id==="work" && pageRole(employee,"work")!=="Employee" ? "Tasks" : id==="assistant" && localAuth ? "Assistant" : label;
          const unread = id==="messages" ? chat?.unread : 0;
          return <button key={id} onClick={()=>go(id)} className={page===id?"selected":""} aria-current={page===id?"page":undefined}
            aria-label={unread ? name+" "+unread+" unread messages" : name}>
            <Icon strokeWidth={1.65}/><span className="nav-label">{name}</span>
            {!!unread && <span className="chat-counter">{unread>99?"99+":unread}</span>}
          </button>;
        })}
      </div>)}
    </SidebarNavigation>
    <div className="sidebar-bottom">
      <div className="copyright">© {new Date().getFullYear()} Castle. All rights reserved.</div>
    </div>
  </>;
  return <>
    <WorkspaceHeader navigationOpen={mobile} openNavigation={()=>setMobile(true)}/>
    <aside id="workspace-navigation" className="sidebar castle-sidebar" data-collapsed={collapsed}>
      <div className="side-brand">
        {logo}
        <button type="button" className="sidebar-toggle" onClick={toggleNavigation} aria-label={toggleLabel}
          title={toggleLabel} aria-expanded={!collapsed} aria-controls="workspace-navigation">
          {collapsed ? <PanelLeftOpen size={20}/> : <PanelLeftClose size={20}/>}
        </button>
      </div>
      {navContent}
    </aside>
    {!collapsed && <SidebarResizer/>}
    <Dialog open={mobile} onOpenChange={setMobile}><DialogContent className="mobile-sidebar" overlayClassName="mobile-nav-shade">
      <DialogTitle className="sr-only">Navigation</DialogTitle><DialogDescription className="sr-only">Browse the Castle workspace.</DialogDescription>
      <div className="side-brand">{logo}</div>
      {navContent}
    </DialogContent></Dialog>
  </>;
}
