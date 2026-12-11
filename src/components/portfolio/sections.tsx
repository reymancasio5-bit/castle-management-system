"use client";

import { useState } from "react";
import { ArrowRight, ArrowUpRight, BookOpen, Coffee, FolderOpen, Layers, MessagesSquare, Sparkles } from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { buildNotes, featuredProjects, profileNavContent } from "@/lib/portfolio";
import { NoteDialog } from "./gallery";

export type PortfolioSection = keyof typeof profileNavContent | "projects";

export function PortfolioSectionPage({section, goGallery}:{section:Exclude<PortfolioSection,"projects">; goGallery:()=>void}) {
  const {navigate,openProject}=useCastle();
  const [note,setNote]=useState<number|null>(null);
  const {title,detail}=profileNavContent[section];
  return <section className="other-section"><header><p className="eyebrow">BrewedOps</p><h1>{title}</h1><p>{detail}</p></header>
    <div className="section-items">
      {section==="tools" && <><button onClick={()=>navigate("assistant")}><Coffee/><span><strong>KapeAI</strong><small>Ask about team progress or plan a task.</small></span><ArrowUpRight/></button><button onClick={()=>navigate("dashboard")}><Layers/><span><strong>Castle workspace</strong><small>Projects, tasks, reviews and reports.</small></span><ArrowUpRight/></button></>}
      {section==="services" && featuredProjects.map(p=><button key={p.id} onClick={()=>openProject(p.id)}><FolderOpen/><span><strong>{p.title}</strong><small>{p.description}</small></span><ArrowUpRight/></button>)}
      {section==="resources" && buildNotes.map((n,i)=><button key={n.title} onClick={()=>setNote(i)}><BookOpen/><span><strong>{n.title}</strong><small>{n.description}</small></span><ArrowUpRight/></button>)}
      {section==="testimonials" && <div className="quiet-empty"><MessagesSquare/><strong>No published testimonials yet</strong><button className="inline-link" onClick={goGallery}>Explore the projects <ArrowRight size={16}/></button></div>}
      {(section==="about" || section==="home") && <><button onClick={goGallery}><FolderOpen/><span><strong>Projects</strong><small>Explore the build portfolio.</small></span><ArrowUpRight/></button><button onClick={()=>navigate("dashboard")}><Sparkles/><span><strong>Castle workspace</strong><small>Open the employee and project management application.</small></span><ArrowUpRight/></button></>}
    </div><NoteDialog index={note} onClose={()=>setNote(null)}/></section>;
}
