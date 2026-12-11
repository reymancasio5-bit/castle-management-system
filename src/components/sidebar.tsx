"use client";

import Image from "next/image";
import { useState } from "react";
import { Accessibility, ArrowRight, ArrowUpRight, BadgeCheck, Bell, BookOpen, Castle, ChartNoAxesColumn, Check, Coffee, Copy, FolderOpen, Gift, House, Layers3, LayoutDashboard, ListChecks, Menu, MessagesSquare, Moon, PersonStanding, Settings, Sparkles, Star, Sun, UserRound, UserPlus, Users, X } from "lucide-react";
import { faDiscord, faFacebook, faGithub, faLinkedin } from "@fortawesome/free-brands-svg-icons";
import { portfolioProfile as profile } from "@/lib/portfolio";
import { roles } from "@/lib/domain";
import { canOpenScreen, useCastle, type Screen } from "./castle-context";
import { BrandIcon } from "./portfolio/previews";
import type { PortfolioSection } from "./portfolio/sections";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

const publicGroups = [
  [{id:"home",label:"Home",Icon:House}],
  [{id:"projects",label:"Projects",Icon:FolderOpen},{id:"tools",label:"Kape Tools",Icon:Coffee},{id:"testimonials",label:"Testimonials",Icon:Star}],
  [{id:"services",label:"Services",Icon:Layers3},{id:"about",label:"About",Icon:UserRound}],
  [{id:"resources",label:"Free resources / Courses",Icon:Gift}],
] as const;
const workGroups = [
  [{id:"dashboard",label:"Overview",Icon:LayoutDashboard},{id:"work",label:"My Work",Icon:ListChecks},{id:"projects",label:"Projects",Icon:FolderOpen}],
  [{id:"team",label:"Team",Icon:Users},{id:"inbox",label:"Inbox",Icon:Bell},{id:"discussions",label:"Discussions",Icon:MessagesSquare}],
  [{id:"access",label:"User access",Icon:UserPlus},{id:"assistant",label:"AI Assistant",Icon:Sparkles},{id:"reports",label:"Reports",Icon:ChartNoAxesColumn},{id:"settings",label:"Settings",Icon:Settings}],
] as const;
const accounts = [
  {name:"Facebook",icon:faFacebook,link:"https://www.facebook.com/search/top?q=brewedops"},
  {name:"LinkedIn",icon:faLinkedin,link:"https://www.linkedin.com/search/results/all/?keywords=BrewedOps"},
  {name:"GitHub",icon:faGithub,link:"https://github.com/search?q=brewedops&type=users"},
  {name:"Discord",icon:faDiscord,link:""},
] as const;

interface Props {
  isCastle:boolean;
  page:Screen | PortfolioSection;
  portfolio:(page:PortfolioSection)=>void;
  dark:boolean;
  toggleDark:()=>void;
  largeText:boolean;
  toggleText:()=>void;
}

export function Sidebar({isCastle,page,portfolio,dark,toggleDark,largeText,toggleText}:Props) {
  const {employee,role,setRole,mode,demoRoleSwitch,navigate,notify}=useCastle();
  const [mobile,setMobile]=useState(false);
  const [access,setAccess]=useState(false);
  const [social,setSocial]=useState<(typeof accounts)[number]|null>(null);
  const [copied,setCopied]=useState(false);
  function go(pageId:string) {
    setMobile(false);
    if (isCastle) navigate(pageId as Screen);
    else portfolio(pageId as PortfolioSection);
  }
  const navContent=<>
    <div className="side-profile">
      <Image className="castle-logo" src="/images/castle-logo.webp" alt="Castle 城堡短租" width={768} height={394} priority/>
      <div className="profile-heading">{isCastle?employee.name:profile.name} <BadgeCheck className="verified" fill="#1474ff" strokeWidth={1.8} aria-label="Verified"/></div>
      <p>{isCastle?employee.title:<>{profile.handle} · <strong>{profile.visits} visits</strong></>}</p>
      {isCastle?<div className="role-switch">{demoRoleSwitch?<label>Demo role <select value={role} onChange={e=>setRole(e.target.value as typeof role)}>{roles.map(r=><option key={r}>{r}</option>)}</select></label>:<span>{role}</span>}</div>:
      <div className="socials">{accounts.map(a=><button key={a.name} title={a.name} aria-label={`View ${a.name} profile information`} onClick={()=>{setSocial(a);setCopied(false);setMobile(false);}}><BrandIcon icon={a.icon}/></button>)}<button onClick={toggleDark} title={dark?"Light appearance":"Dark appearance"} aria-label={dark?"Use light appearance":"Use dark appearance"}>{dark?<Sun/>:<Moon className="moon-icon"/>}</button></div>}
    </div>
    <nav className="side-navigation" aria-label={isCastle?"Castle workspace":"Portfolio"}>
      {(isCastle?workGroups:publicGroups).map((group,i)=><div className="nav-group" key={i}>{group.filter(({id})=>!isCastle || canOpenScreen(id as Screen,role)).map(({id,label,Icon})=><button key={id} onClick={()=>go(id)} className={page===id?"selected":""} aria-current={page===id?"page":undefined}><Icon strokeWidth={1.65}/><span>{isCastle && id==="work" && role!=="Employee"?"Tasks":label}</span></button>)}</div>)}
    </nav>
    <div className="sidebar-bottom">
      {(!isCastle || role==="Administrator") && <button className="workspace-switch" onClick={()=>{setMobile(false);if(isCastle)portfolio("projects");else navigate("dashboard");}}>{isCastle?<BookOpen/>:<Castle/>}<span>{isCastle?"BrewedOps portfolio":"Castle workspace"}</span>{mode==="demo" && <small>Demo</small>}<ArrowUpRight/></button>}
      <div className="copyright"><button className="access-button" title="Accessibility options" aria-label="Accessibility options" onClick={()=>{setMobile(false);setAccess(true);}}><PersonStanding strokeWidth={1.6}/></button><span>© {profile.year}<br/>{profile.name}. All rights reserved.</span></div>
    </div>
  </>;
  return <>
    <div className="mobile-bar"><button onClick={()=>setMobile(true)} aria-label="Open navigation"><Menu/></button><span>{isCastle?"Castle workspace":profile.name}</span>{mode==="demo"&&<small>Demo</small>}</div>
    <aside className={`sidebar ${isCastle?"castle-sidebar":""}`}>{navContent}</aside>
    <Dialog open={mobile} onOpenChange={setMobile}><DialogContent className="mobile-sidebar"><DialogTitle className="sr-only">Navigation</DialogTitle><DialogDescription className="sr-only">Browse the portfolio and Castle workspace.</DialogDescription>{navContent}</DialogContent></Dialog>
    <Dialog open={access} onOpenChange={setAccess}><DialogContent><Accessibility className="section-icon"/><DialogTitle>Accessibility options</DialogTitle><DialogDescription>Choose how this workspace appears on your device.</DialogDescription>
      <div className="setting-row"><span>Larger text</span><button role="switch" aria-checked={largeText} onClick={toggleText}>{largeText?<Check/>:<X/>} {largeText?"On":"Off"}</button></div>
      <div className="setting-row"><span>Dark appearance</span><button role="switch" aria-checked={dark} onClick={toggleDark}>{dark?<Moon/>:<Sun/>} {dark?"On":"Off"}</button></div>
    </DialogContent></Dialog>
    <Dialog open={social!==null} onOpenChange={o=>{if(!o)setSocial(null);}}><DialogContent>{social && <><div className="social-large"><BrandIcon icon={social.icon}/></div><DialogTitle>{social.name}</DialogTitle><DialogDescription>{profile.name} · {profile.handle}</DialogDescription><div className="dialog-actions"><button className="action-button" onClick={async()=>{try{await navigator.clipboard.writeText(profile.handle);setCopied(true);}catch{notify("Copy the handle shown above.");}}}>{copied?<Check size={16}/>:<Copy size={16}/>} {copied?"Copied":"Copy handle"}</button>{social.link && <a className="inline-link" target="_blank" rel="noreferrer" href={social.link}>Find on {social.name}<ArrowRight size={16}/></a>}</div></>}</DialogContent></Dialog>
  </>;
}
