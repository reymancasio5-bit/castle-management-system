"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CalendarDays, Castle, Check, RefreshCw, UserRound, X } from "lucide-react";
import { castleApi } from "@/lib/api";
import type { Command, Role } from "@/lib/domain";
import { CastleContext, useCastle, canOpenScreen, type Screen } from "./castle-context";
import { AccessScreen, InvitationLanding } from "./operations/access";
import { Gallery } from "./portfolio/gallery";
import { PortfolioSectionPage, type PortfolioSection } from "./portfolio/sections";
import { profileNavContent } from "@/lib/portfolio";
import { Sidebar } from "./sidebar";
import { AssistantScreen, DashboardScreen, InboxScreen, ReportsScreen, SettingsScreen } from "./operations";
import { DiscussionsScreen, ProjectDrawer, TaskDrawer, TeamScreen, WorkScreen } from "./work";
import { accessibleProjects, visibleTasks } from "./work/work-logic";

const screens = ["dashboard","work","projects","team","inbox","discussions","assistant","reports","settings","access"];
const subscribeToHash = (callback:()=>void) => {
  window.addEventListener("hashchange",callback);
  return ()=>window.removeEventListener("hashchange",callback);
};
const getHash = ()=>window.location.hash.slice(1);
const emptyHash = ()=>"";
function readPreference(key:string) {
  try {return localStorage.getItem(key)==="true";} catch {return false;}
}
function useAppearance(key:string) {
  const value=useSyncExternalStore(subscribeToPreferences,()=>readPreference(key),()=>false);
  const [memory,setMemory]=useState<boolean | null>(null);
  return [memory??value,()=>{
    const next=!(memory??value);
    setMemory(next);
    try {localStorage.setItem(key,String(next));} catch {}
    window.dispatchEvent(new Event("castle-preferences"));
  }] as const;
}
function subscribeToPreferences(callback:()=>void) {
  window.addEventListener("storage",callback);
  window.addEventListener("castle-preferences",callback);
  return ()=>{window.removeEventListener("storage",callback);window.removeEventListener("castle-preferences",callback);};
}

function CanvasLines() {
  return <svg className="canvas-lines" viewBox="0 0 1910 867" preserveAspectRatio="none" aria-hidden="true">
    <path d="M560 -15 C645 147 815 71 901 213 S887 450 806 596 S708 764 597 879 M1226 -14 C1270 120 1371 156 1423 280 S1323 469 1361 647 S1382 803 1375 882 M1669 881 C1610 739 1518 719 1522 553"/>
  </svg>;
}
function ProjectList() {
  const {workspace,employee,role,openProject}=useCastle();
  const projects=accessibleProjects(workspace.projects,role,employee.id);
  const allowedTasks=visibleTasks(workspace.tasks,workspace.projects,role,employee.id);
  return <section className="other-section"><header><p className="eyebrow">Castle workspace</p><h1>Projects</h1><p>Track progress, ownership and delivery dates across your projects.</p></header><div className="castle-projects">{projects.map(p=>{
    const tasks=allowedTasks.filter(t=>t.projectId===p.id);
    const done=tasks.filter(t=>t.status==="Done").length;
    const progress=tasks.length?Math.round(done*100/tasks.length):0;
    return <button className="castle-project" key={p.id} onClick={()=>openProject(p.id)}><span className="project-glyph"><Castle size={21}/></span><ArrowUpRight className="card-link"/><h2>{p.name}</h2><p>{p.description}</p><div><strong>{progress}% complete</strong><small>{done} of {tasks.length} tasks</small></div><progress max={100} value={progress}/><footer><span><UserRound/>{workspace.employees.find(e=>e.id===p.ownerId)?.name}</span><span><CalendarDays/>{p.targetDate}</span></footer></button>;
  })}</div>{!projects.length&&<p>No projects are assigned to you yet.</p>}</section>;
}
const workspaceScreens = {dashboard:DashboardScreen,access:AccessScreen,projects:ProjectList,work:WorkScreen,team:TeamScreen,inbox:InboxScreen,discussions:DiscussionsScreen,assistant:AssistantScreen,reports:ReportsScreen,settings:SettingsScreen};

function WorkspaceApp() {
  const hash=useSyncExternalStore(subscribeToHash,getHash,emptyHash);
  const [area,slug]=hash.split("/");
  const requested=(area==="castle" && screens.includes(slug)?slug:"dashboard") as Screen;
  const section=(area==="portfolio" && Object.hasOwn(profileNavContent,slug) ? slug:"projects") as PortfolioSection;
  const [dark,toggleDark]=useAppearance("castle-dark");
  const [largeText,toggleText]=useAppearance("castle-large-text");
  const [detail,setDetail]=useState<{task?:string; project?:string}>({});
  const [toast,setToast]=useState("");
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const client=useQueryClient();
  const query=useQuery({queryKey:["workspace"],queryFn:()=>castleApi.getWorkspace(),staleTime:Infinity,retry:false});
  useEffect(()=>{
    const refresh=(event:StorageEvent)=>{
      if(event.key==="castle.synthetic-workspace.v1" && castleApi.getMode()==="demo") void client.invalidateQueries({queryKey:["workspace"]});
    };
    window.addEventListener("storage",refresh);
    return ()=>window.removeEventListener("storage",refresh);
  },[client]);
  const notify=useCallback((message:string)=>{setToast(message);clearTimeout(timer.current);timer.current=setTimeout(()=>setToast(""),4800);},[setToast]);
  const mutation=useMutation({mutationFn:(command:Command)=>castleApi.execute(command),scope:{id:"castle-writes"},onSuccess:result=>client.setQueryData(["workspace"],result),onError:(error:Error)=>notify(error.message)});
  useEffect(()=>{document.documentElement.dataset.theme=dark?"dark":"light";document.documentElement.classList.toggle("large-text",largeText);},[dark,largeText]);
  useEffect(()=>{
    const reset=()=>{setDetail({});window.scrollTo(0,0);};
    window.addEventListener("hashchange",reset);
    return ()=>{window.removeEventListener("hashchange",reset);clearTimeout(timer.current);};
  },[]);
  const workspace=query.data;
  if (query.isError) return <main className="load-state"><Castle/><h1>Castle could not open the workspace</h1><p role="alert">{query.error.message}</p><button className="action-button" onClick={()=>void query.refetch()}><RefreshCw size={16}/>Retry</button></main>;
  if (!workspace) return <div className="loading-shell" role="status" aria-label="Loading workspace"><div/><main><i/><i/><div/></main><span className="sr-only">Loading workspace…</span></div>;
  const employee=workspace.employees.find(e=>e.id===workspace.viewerId)!;
  const mode=castleApi.getMode();
  const isCastle=area!=="portfolio" || employee.role!=="Administrator";
  const screen=canOpenScreen(requested,employee.role)?requested:"dashboard";
  const demoRoleSwitch=castleApi.canPreviewRoles();
  const navigate=(target:Screen)=>{setDetail({});window.location.hash=`castle/${target}`;};
  const portfolio=(target:PortfolioSection)=>{setDetail({});window.location.hash=`portfolio/${target}`;};
  const setRole=async(role:Role)=>{
    if(!demoRoleSwitch)return;
    const target=workspace.employees.find(e=>e.role===role);
    if(!target)return;
    castleApi.setDemoActor(target.id);
    setDetail({});
    const result=await query.refetch();
    if(result.isSuccess)notify(`Viewing Castle as ${target.name} · ${role}`);
  };
  const Display=workspaceScreens[screen];
  return <CastleContext.Provider value={{
    workspace,employee,role:employee.role,mode,demoRoleSwitch,setRole,navigate,notify,
    openTask:id=>{
      const allowed=visibleTasks(workspace.tasks,workspace.projects,employee.role,employee.id);
      if (allowed.some(task=>task.id===id)) setDetail(previous=>({...previous,task:id}));
      else notify("This task is outside your current workspace view.");
    },
    openProject:id=>{
      const allowed=accessibleProjects(workspace.projects,employee.role,employee.id);
      if (allowed.some(project=>project.id===id)) setDetail({project:id});
      else notify("This project is outside your current workspace view.");
    },
    mutate:async(command,successMessage)=>{await mutation.mutateAsync(command);if(successMessage)notify(successMessage);},
  }}>{area==="invite" ? <InvitationLanding invitationId={slug}/> : <div className={`app-shell ${isCastle?"workspace-shell":"portfolio-shell"}`}>
    <a className="skip-link" href="#main-content" onClick={e=>{e.preventDefault();document.getElementById("main-content")?.focus();}}>Skip to content</a>
    <CanvasLines/><Sidebar isCastle={isCastle} page={isCastle?screen:section} portfolio={portfolio} dark={dark} toggleDark={toggleDark} largeText={largeText} toggleText={toggleText}/>
    <main className="main-content" id="main-content" tabIndex={-1} key={hash}>
      {isCastle?<Display/>:section==="projects"?<Gallery/>:<PortfolioSectionPage section={section} goGallery={()=>portfolio("projects")}/>}
    </main>
    {(!isCastle || screen!=="assistant") && <button className="help-float" onClick={()=>navigate("assistant")} aria-label="How can I help? Open Castle AI Assistant"><span>How can I help?</span><i><Image src="/icon.png" alt="" width={82} height={82}/><b/></i></button>}
    {detail.project && !detail.task && <ProjectDrawer key={detail.project} projectId={detail.project} onClose={()=>setDetail({})}/>}
    {detail.task && <TaskDrawer key={detail.task} taskId={detail.task} onClose={()=>setDetail(p=>({project:p.project}))}/>}
    <div className="toast-area" role="status" aria-live="polite">{toast && <div className="castle-toast"><Check size={17}/>{toast}<button onClick={()=>setToast("")} aria-label="Dismiss notification"><X size={15}/></button></div>}</div>
  </div>}</CastleContext.Provider>;
}

export function CastleApp() {
  const [client]=useState(()=>new QueryClient());
  return <QueryClientProvider client={client}><WorkspaceApp/></QueryClientProvider>;
}
