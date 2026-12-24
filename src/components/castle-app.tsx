"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Castle, Check, X } from "lucide-react";
import { castleApi } from "@/lib/api";
import { isActiveMember } from "@/lib/teams";
import { pageIds } from "@/lib/page-access";
import { CastleError, type BoardName, type Command, type Role } from "@/lib/domain";
import { AuthScreen } from "./auth";
import { CastleContext, canOpenScreen, type Screen } from "./castle-context";
import { AccessScreen, InvitationLanding } from "./operations/access";
import { Sidebar } from "./sidebar";
import { MessengerProvider } from "./messenger/context";
import { MessengerDock, MessagesScreen } from "./messenger/screen";
import { AssistantScreen, DashboardScreen, ReportsScreen, SettingsScreen } from "./operations";
import { TeamScreen, WorkScreen } from "./work";
import { memberTasks, projectAccess } from "./work/work-logic";
import { TaskUpdatesPanel, ProjectUpdatesPanel } from "./work/updates";
import { linkedBoardUpdates, linkedUpdates, updatesHash } from "./work/update-data";

const OnboardingScreen = dynamic(() => import("./onboarding/screen"), {
  loading: () => <p role="status">Loading Onboarding Team…</p>,
});
const StandaloneBoards = dynamic(() => import("./boards/standalone-board"), {
  loading: () => <p role="status">Loading boards…</p>,
});
const SopScreen = dynamic(() => import("./sop/screen"), {
  loading: () => <p role="status">Loading procedures…</p>,
});
const screens = [...pageIds, "settings", "access"];
const subscribeToHash = (callback:()=>void) => {
  window.addEventListener("hashchange",callback);
  return ()=>window.removeEventListener("hashchange",callback);
};
const getHash = ()=>window.location.hash.slice(1);
function setHash(hash: string) {
  window.location.hash = hash;
}
const emptyHash = ()=>"";
function usePreference(key:string) {
  const [fallback,setFallback]=useState<boolean | null>(null);
  const stored=useSyncExternalStore(subscribeToPreferences,()=>{
    try {return localStorage.getItem(key)==="true";} catch {return false;}
  },()=>false);
  const set=(value:boolean)=>{
    try {
      localStorage.setItem(key,String(value));
      setFallback(null);
      window.dispatchEvent(new Event("castle-preferences"));
    } catch {setFallback(value);}
  };
  return [fallback??stored,set] as const;
}
function subscribeToPreferences(callback:()=>void) {
  window.addEventListener("storage",callback);
  window.addEventListener("castle-preferences",callback);
  return ()=>{window.removeEventListener("storage",callback);window.removeEventListener("castle-preferences",callback);};
}

function ProjectList(){return <WorkScreen kind="projects"/>;}
const workspaceScreens = {board:StandaloneBoards,dashboard:DashboardScreen,access:AccessScreen,projects:ProjectList,work:WorkScreen,team:TeamScreen,messages:MessagesScreen,assistant:AssistantScreen,reports:ReportsScreen,settings:SettingsScreen,onboarding:OnboardingScreen,sop:SopScreen};

// Keep bookmarked project conversations reachable after removing the old page.
function projectBookmark(hash:string) {
  const match=/^castle\/discussions(?:\/([^/?]+))?\/?(?:\?(.*))?$/.exec(hash);
  if(!match) return;
  if(match[1]) {
    try {
      const id=decodeURIComponent(match[1]);
      return updatesHash("projects",id,new URLSearchParams(match[2]).get("update") || undefined);
    } catch { /* A malformed link still leads to the project list. */ }
  }
  return "#castle/projects";
}

function WorkspaceApp() {
  const hash=useSyncExternalStore(subscribeToHash,getHash,emptyHash);
  const [area,slug,section]=hash.split("/");
  const bookmark=projectBookmark(hash);
  const requested=(bookmark ? "projects" : area==="castle" && screens.includes(slug)?slug:"dashboard") as Screen;
  useEffect(()=>{
    if (area==="portfolio") window.location.replace("#castle/dashboard");
  },[area]);
  const [dark,setDark]=usePreference("castle-dark");
  const [selection,setSelection]=useState<{board:BoardName; rowId:string}>();
  const [toast,setToast]=useState("");
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const client=useQueryClient();
  const query=useQuery({
    queryKey:["workspace"],queryFn:()=>castleApi.getWorkspace(),staleTime:Infinity,retry:false,
    refetchOnWindowFocus:()=>castleApi.hasLocalAuth() ? "always" : false,
    refetchOnReconnect:()=>castleApi.hasLocalAuth() ? "always" : false,
  });
  const localAuth=castleApi.hasLocalAuth();
  const authError=query.error instanceof CastleError && query.error.status===401 ? query.error.code : null;
  const watchSession=localAuth || authError==="SETUP_REQUIRED" || authError==="SIGN_IN_REQUIRED" || authError==="PASSWORD_CHANGE_REQUIRED";
  useEffect(()=>{
    if(!watchSession || typeof BroadcastChannel==="undefined")return;
    const channel=new BroadcastChannel("castle-session");
    channel.onmessage=()=>window.location.reload();
    return ()=>channel.close();
  },[watchSession]);
  useEffect(()=>{
    const refresh=(event:StorageEvent)=>{
      if(event.key==="castle.synthetic-workspace.v2" && castleApi.getMode()==="demo") void client.invalidateQueries({queryKey:["workspace"]});
    };
    window.addEventListener("storage",refresh);
    return ()=>window.removeEventListener("storage",refresh);
  },[client]);
  const notify=useCallback((message:string)=>{setToast(message);clearTimeout(timer.current);timer.current=setTimeout(()=>setToast(""),4800);},[setToast]);
  const mutation=useMutation({
    mutationFn:(command:Command)=>castleApi.execute(command),scope:{id:"castle-writes"},
    // Each edit returns the entire workspace. The query owns the current copy,
    // so release superseded write results promptly during long editing sessions.
    gcTime:5_000,
    onSuccess:async (result,command)=>{
      // A slower background read must not overwrite a successful write.
      await client.cancelQueries({queryKey:["workspace"],exact:true});
      client.setQueryData(["workspace"],result);
      if ("employeeId" in command || command.type === "inviteUser" || command.type === "revokeInvitation") {
        void client.invalidateQueries({queryKey:["access"]});
        client.removeQueries({queryKey:["onboarding"],type:"inactive"});
      }
    },
    onError:(error:Error, command)=>{
      if((command.type==="deleteProjects" || "employeeId" in command || "boardId" in command) && error instanceof CastleError && [403,404,409].includes(error.status)){
        void client.invalidateQueries({queryKey:["workspace"]});
      }
      notify(error.message);
    },
  });
  useLayoutEffect(()=>{
    if(!query.isFetched)return;
    document.documentElement.dataset.theme=dark?"dark":"light";
  },[dark,query.isFetched]);
  useEffect(()=>{
    const reset=(event: HashChangeEvent)=>{
      setSelection(undefined);
      if (event.oldURL && [event.oldURL, event.newURL].every(url => new URL(url).hash.startsWith("#castle/onboarding"))) return;
      window.scrollTo(0,0);
    };
    window.addEventListener("hashchange",reset);
    return ()=>{window.removeEventListener("hashchange",reset);clearTimeout(timer.current);};
  },[]);
  const workspace=query.data;
  const employee=workspace?.employees.find(e=>e.id===workspace.viewerId);
  const mode=castleApi.getMode();
  const allowed = (page: Screen) => !!employee && canOpenScreen(page, employee, localAuth, mode);
  const screen = allowed(requested) ? requested : pageIds.find(allowed) ?? "settings";
  const linked = linkedUpdates(hash);
  const redirect = requested !== screen || !!bookmark;
  useLayoutEffect(() => {
    // Drop inaccessible deep links so a later permission or account change
    // cannot unexpectedly reopen a stale drawer.
    if (!employee || !redirect || area !== "castle" || getHash() !== hash) return;
    window.history.replaceState(null, "", bookmark && screen==="projects" ? bookmark : "#castle/" + screen);
    window.dispatchEvent(new Event("hashchange"));
  }, [area, hash, employee, redirect, screen, bookmark]);
  if(authError==="SETUP_REQUIRED")return <AuthScreen type="setup"/>;
  if(authError==="PASSWORD_CHANGE_REQUIRED")return <AuthScreen key="change" type="changePassword"/>;
  if(area==="join" && slug && (authError==="SIGN_IN_REQUIRED" || (workspace && localAuth))){
    return <AuthScreen key={hash} type="join" token={slug} currentUser={authError ? undefined : workspace?.settings.displayName}/>;
  }
  if(authError==="SIGN_IN_REQUIRED")return <AuthScreen type="login"/>;
  const accessDenied=query.error instanceof CastleError && [401,403].includes(query.error.status);
  if (query.isError && (!workspace || accessDenied)) return <main className="load-state"><Castle/><h1>Castle could not open the workspace</h1><p role="alert">{query.error.message}</p><button className="action-button" onClick={()=>void query.refetch()}>Retry</button></main>;
  if (!workspace || !employee) return <div className="loading-shell" role="status" aria-label="Loading workspace"><div/><main><i/><i/><div/></main><span className="sr-only">Loading workspace…</span></div>;
  const activeSection = redirect ? undefined : section;
  const messaging = allowed("messages");
  const candidate = linked ?? selection;
  const panel = candidate && allowed(candidate.board === "tasks" ? "work" : "projects") ? candidate : undefined;
  const openItem=(board:BoardName,rowId:string)=>{
    // Keep the current non-board view in place behind the panel.
    if (screen===(board==="tasks" ? "work" : "projects")) setHash(updatesHash(board,rowId));
    else setSelection({board,rowId});
  };
  const closeUpdates=()=>{
    if (!linked) return setSelection(undefined);
    window.history.replaceState(null,"","#castle/"+screen);
    window.dispatchEvent(new Event("hashchange"));
  };
  const demoRoleSwitch=castleApi.canPreviewRoles();
  const navigate=(target:Screen)=>{
    if (!allowed(target)) return notify("You don’t have access to this page.");
    setSelection(undefined);
    setHash(`#castle/${target}`);
  };
  const setRole=async(role:Role)=>{
    if(!demoRoleSwitch)return;
    const target=workspace.employees.find(e=>e.role===role && isActiveMember(e));
    if(!target)return;
    castleApi.setDemoActor(target.id);
    setSelection(undefined);
    const result=await query.refetch();
    if(result.isSuccess)notify(`Viewing Castle as ${target.name} · ${role}`);
  };
  const Display=workspaceScreens[screen];
  return <CastleContext.Provider value={{
    workspace,employee,role:employee.role,mode,localAuth,demoRoleSwitch,setRole,navigate,notify,dark,setDark,
    openTask:id=>{
      const tasks=memberTasks(workspace.tasks,workspace.projects,employee);
      if (tasks.some(task=>task.id===id)) openItem("tasks",id);
      else notify("This task is outside your current workspace view.");
    },
    openProject:id=>{
      const project=workspace.projects.find(p=>p.id===id);
      if (project && projectAccess(project,employee)) openItem("projects",id);
      else notify("This project is outside your current workspace view.");
    },
    mutate:async(command,successMessage)=>{await mutation.mutateAsync(command);if(successMessage)notify(successMessage);},
  }}><MessengerProvider viewerId={messaging ? employee.id : undefined} full={screen==="messages"} selected={activeSection}>
  {area==="invite" && !localAuth ? <InvitationLanding invitationId={slug}/> : <div className={"app-shell workspace-shell" + (screen==="board" ? " board-shell standalone-shell" : screen==="work" || screen==="projects" || screen==="onboarding" ? " board-shell" : "")} onClickCapture={event=>{
    const button=event.target instanceof Element ? event.target.closest("button:hover") : null;
    if (!button || button.hasAttribute("data-icon-resting")) return;
    button.setAttribute("data-icon-resting","");
    button.addEventListener("pointerleave",()=>button.removeAttribute("data-icon-resting"),{once:true});
  }}>
    <a className="skip-link" href="#main-content" onClick={e=>{e.preventDefault();document.getElementById("main-content")?.focus();}}>Skip To Content</a>
    <Sidebar page={screen}/>
    <main className="main-content" id="main-content" data-page={screen} tabIndex={-1} key={screen}>
      <Display key={employee.id + ":" + (employee.accessRevision ?? 0)} section={activeSection}
        {...(screen==="board" && !redirect ? {boardUpdates:linkedBoardUpdates(hash)} : {})}/>
    </main>
    {allowed("assistant") && !["assistant","board","work","projects","onboarding","messages","access","sop","dashboard"].includes(screen) && <button className="help-float" onClick={()=>navigate("assistant")} aria-label={localAuth ? "Open workspace assistant" : "How can I help? Open Castle AI Assistant"}><i><Image src="/icon.png" alt="" width={82} height={82}/><b/></i></button>}
    {messaging && screen!=="messages" && <MessengerDock/>}
    {panel?.board==="tasks" && <TaskUpdatesPanel key={employee.id+":"+hash+":"+panel.rowId}
      rowId={panel.rowId} updateId={linked?.updateId} onClose={closeUpdates}/>}
    {panel?.board==="projects" && <ProjectUpdatesPanel key={employee.id+":"+hash+":"+panel.rowId}
      rowId={panel.rowId} updateId={linked?.updateId} onClose={closeUpdates}/>}
    <div className="toast-area" role="status" aria-live="polite">{toast && <div className="castle-toast"><Check size={17}/>{toast}<button onClick={()=>setToast("")} aria-label="Dismiss notification"><X size={15}/></button></div>}</div>
  </div>}</MessengerProvider></CastleContext.Provider>;
}

export function CastleApp() {
  const [client]=useState(()=>new QueryClient());
  return <QueryClientProvider client={client}><WorkspaceApp/></QueryClientProvider>;
}
