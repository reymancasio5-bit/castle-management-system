"use client";

import { ArrowLeft, ArrowRight, ArrowUpRight, MousePointerClick } from "lucide-react";
import { useState } from "react";
import { useCastle } from "@/components/castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { buildNotes, featuredProjects } from "@/lib/portfolio";
import { accessibleProjects } from "@/components/work/work-logic";
import { AgentPreview, AppsPreview, FunnelPreview, Mark, PlanPreview, WorkflowPreview } from "./previews";

export function NoteDialog({ index, onClose }:{index:number | null; onClose:()=>void}) {
  const { openProject,workspace,employee,role } = useCastle();
  if (index === null || !buildNotes[index]) return null;
  const note=buildNotes[index];
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent>
    <div className="note-icon"><Mark type={index===0?"ghl":"agent"}/></div>
    <p className="eyebrow">{note.eyebrow}</p><DialogTitle>{note.title}</DialogTitle><DialogDescription>{note.intro}</DialogDescription>
    <ol className="notes-steps">{note.steps.map(([title,body])=><li key={title}><strong>{title}</strong><p>{body}</p></li>)}</ol>
    {accessibleProjects(workspace.projects,role,employee.id).some(p=>p.id===note.projectId && p.name===featuredProjects.find(f=>f.id===p.id)?.title) && <button className="action-button" onClick={()=>{onClose();openProject(note.projectId);}}>Open project <ArrowUpRight size={17}/></button>}
  </DialogContent></Dialog>;
}
export function Gallery() {
  const { openProject, workspace, role, employee }=useCastle();
  const [selectedNote,setNote]=useState<number|null>(null);
  const [selectedProject,setProject]=useState<number|null>(null);
  const project=selectedProject===null?null:featuredProjects[selectedProject];
  const Preview=selectedProject===null?null:[WorkflowPreview,PlanPreview,FunnelPreview,AgentPreview,AppsPreview][selectedProject];
  return <section className="portfolio-projects" aria-labelledby="projects-title">
    <header className="gallery-intro"><p className="eyebrow">Projects</p><h1 id="projects-title">Real apps, funnels and GHL builds you can open.</h1><p>Everything here shipped. Open a card to walk through the work at full size.</p></header>
    <div className="gallery-board">
      <div className="board-hint"><MousePointerClick strokeWidth={1.6}/> Click a card to open it</div>
      {featuredProjects.map((project,i)=><button type="button" className={`feature-card feature-${project.kind}`} key={project.id} onClick={()=>setProject(i)} aria-label={`Open ${project.title}`}>
        <div className="feature-copy">
          <div className="mark-stack">{i<3?<Mark type="ghl"/>:i===3?<><Mark type="agent"/><Mark type="openai"/><Mark type="cat"/></>:<><Mark type="play"/><Mark type="expo"/><Mark type="chrome"/></>}</div>
          <h2>{project.title}</h2><p>{project.description}</p>
        </div>
        {i===0?<WorkflowPreview/>:i===1?<PlanPreview/>:i===2?<FunnelPreview/>:i===3?<AgentPreview/>:<AppsPreview/>}
      </button>)}
      <div className="build-notes">{buildNotes.map((note,i)=><button className="note-card" key={note.title} onClick={()=>setNote(i)}>
        <Mark type={i===0?"ghl":"agent"}/><div className="note-clip"><small>{note.eyebrow}</small><strong>{note.title}</strong><p>{note.description}</p></div><span className="note-arrow"><ArrowUpRight/></span>
      </button>)}</div>
    </div>
    <NoteDialog index={selectedNote} onClose={()=>setNote(null)}/>
    <Dialog open={selectedProject!==null} onOpenChange={open=>{if(!open)setProject(null);}}><DialogContent className="project-showcase">
      {project&&Preview&&selectedProject!==null&&<><p className="eyebrow">Project walkthrough</p><DialogTitle>{project.title}</DialogTitle><DialogDescription>{project.description}</DialogDescription>
        <div className={`showcase-stage stage-${project.kind}`}><Preview/></div>
        <div className="showcase-controls"><div><button title="Previous project" aria-label="Previous project" onClick={()=>setProject((selectedProject+featuredProjects.length-1)%featuredProjects.length)}><ArrowLeft size={17}/></button><span>{selectedProject+1} / {featuredProjects.length}</span><button title="Next project" aria-label="Next project" onClick={()=>setProject((selectedProject+1)%featuredProjects.length)}><ArrowRight size={17}/></button></div>
          {accessibleProjects(workspace.projects,role,employee.id).some(p=>p.id===project.id&&p.name===project.title)&&<button className="action-button" onClick={()=>{setProject(null);openProject(project.id);}}>Project details <ArrowUpRight size={16}/></button>}
        </div></>}
    </DialogContent></Dialog>
  </section>;
}
