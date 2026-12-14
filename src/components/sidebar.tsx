"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Accessibility, BadgeCheck, Bell, ChartNoAxesColumn, Check, FolderOpen, LayoutDashboard, ListChecks, Menu, MessagesSquare, Moon, UserRound, Settings, Sparkles, Sun, UserPlus, Users, X } from "lucide-react";
import { roles } from "@/lib/domain";
import { canOpenScreen, useCastle, type Screen } from "./castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

const workGroups = [
  [{id:"dashboard",label:"Overview",Icon:LayoutDashboard},{id:"work",label:"My Work",Icon:ListChecks},{id:"projects",label:"Projects",Icon:FolderOpen}],
  [{id:"team",label:"Team",Icon:Users},{id:"inbox",label:"Inbox",Icon:Bell},{id:"discussions",label:"Discussions",Icon:MessagesSquare}],
  [{id:"access",label:"User access",Icon:UserPlus},{id:"assistant",label:"AI Assistant",Icon:Sparkles},{id:"reports",label:"Reports",Icon:ChartNoAxesColumn},{id:"settings",label:"Settings",Icon:Settings}],
] as const;

interface Props {
  page:Screen;
  dark:boolean;
  toggleDark:()=>void;
  largeText:boolean;
  toggleText:()=>void;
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

export function Sidebar({page,dark,toggleDark,largeText,toggleText}:Props) {
  const {employee,role,setRole,mode,demoRoleSwitch,navigate}=useCastle();
  const [mobile,setMobile]=useState(false);
  const [access,setAccess]=useState(false);
  function go(pageId:Screen) {
    setMobile(false);
    navigate(pageId);
  }
  const navContent=<>
    <div className="side-profile">
      <Image className="castle-logo" src="/images/castle-logo.webp" alt="Castle 城堡短租" width={768} height={394} priority/>
      <div className="profile-heading">{employee.name} <BadgeCheck className="verified" fill="#1474ff" strokeWidth={1.8} aria-label="Verified"/></div>
      <p>{employee.title}</p>
      <div className="role-switch">{demoRoleSwitch?<label>Demo role <select value={role} onChange={e=>setRole(e.target.value as typeof role)}>{roles.map(r=><option key={r}>{r}</option>)}</select></label>:<span>{role}</span>}</div>
    </div>
    <SidebarNavigation>
      {workGroups.map((group,i)=><div className="nav-group" key={i}>
        {group.filter(({id})=>canOpenScreen(id,role)).map(({id,label,Icon})=>
          <button key={id} onClick={()=>go(id)} className={page===id?"selected":""} aria-current={page===id?"page":undefined}>
            <Icon strokeWidth={1.65}/><span>{id==="work" && role!=="Employee"?"Tasks":label}</span>
          </button>)}
      </div>)}
    </SidebarNavigation>
    <div className="sidebar-bottom">
      <div className="copyright"><button className="access-button" title="Accessibility options" aria-label="Accessibility options" onClick={()=>{setMobile(false);setAccess(true);}}><UserRound strokeWidth={1.6}/></button><span>© {new Date().getFullYear()}<br/>Castle. All rights reserved.</span></div>
    </div>
  </>;
  return <>
    <div className="mobile-bar"><button onClick={()=>setMobile(true)} aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={mobile}><Menu/></button><span>Castle workspace</span>{mode==="demo"&&<small>Demo</small>}</div>
    <aside className="sidebar castle-sidebar">{navContent}</aside>
    <Dialog open={mobile} onOpenChange={setMobile}><DialogContent className="mobile-sidebar" overlayClassName="mobile-nav-shade"><DialogTitle className="sr-only">Navigation</DialogTitle><DialogDescription className="sr-only">Browse the Castle workspace.</DialogDescription>{navContent}</DialogContent></Dialog>
    <Dialog open={access} onOpenChange={setAccess}><DialogContent><Accessibility className="section-icon"/><DialogTitle>Accessibility options</DialogTitle><DialogDescription>Choose how this workspace appears on your device.</DialogDescription>
      <div className="setting-row"><span>Larger text</span><button role="switch" aria-checked={largeText} onClick={toggleText}>{largeText?<Check/>:<X/>} {largeText?"On":"Off"}</button></div>
      <div className="setting-row"><span>Dark appearance</span><button role="switch" aria-checked={dark} onClick={toggleDark}>{dark?<Moon/>:<Sun/>} {dark?"On":"Off"}</button></div>
    </DialogContent></Dialog>
  </>;
}
