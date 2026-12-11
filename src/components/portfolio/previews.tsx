import { faChrome, faGooglePlay, faOpenai } from "@fortawesome/free-brands-svg-icons";
import type { IconDefinition } from "@fortawesome/free-brands-svg-icons";
import { Cat, ChevronUp, Coffee, FileText, Search } from "lucide-react";
import { previewWorkflows } from "@/lib/portfolio";

export function BrandIcon({ icon }: { icon: IconDefinition }) {
  const [width, height, , , path] = icon.icon;
  return <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true" fill="currentColor">{(Array.isArray(path)?path:[path]).map((d,i)=><path key={i} d={d}/>)}</svg>;
}

type MarkType = "ghl" | "agent" | "openai" | "cat" | "play" | "expo" | "chrome";
export function Mark({ type }: {type: MarkType}) {
  return <span className={`tool-mark mark-${type}`} aria-hidden="true">
    {type === "ghl" && <svg viewBox="0 0 36 36"><path fill="#ffbd00" d="M2 11 9 4l7 7h-5v21H7V11Z"/><path fill="#04a7ec" d="m11 19 7-8 7 8h-5v13h-5V19Z"/><path fill="#5bce17" d="m21 11 7-7 7 7h-5v21h-4V11Z"/></svg>}
    {type === "agent" && <svg viewBox="0 0 36 36" shapeRendering="crispEdges"><path fill="#e57b55" d="M3 11h3V8h25v4h2v9h-3v8h-3v-7h-5v9h-3v-9h-7v8H9v-8H5v7H3V18H1v-4h2Z"/><path fill="#20242b" d="M8 13h3v3H8zm17 0h3v3h-3z"/></svg>}
    {type === "openai" && <BrandIcon icon={faOpenai}/>}
    {type === "cat" && <Cat strokeWidth={2.6}/>}
    {type === "play" && <BrandIcon icon={faGooglePlay}/>}
    {type === "expo" && <ChevronUp strokeWidth={5}/>}
    {type === "chrome" && <BrandIcon icon={faChrome}/>}
  </span>;
}

function MiniWindow({second=false}:{second?:boolean}) {
  return <div className="mini-window">
    <div className="window-dots"><i/><i/><i/></div>
    <div className="mini-toolbar"><b>castle.</b> &nbsp; Workflows &nbsp; Overview &nbsp; | &nbsp; Online Workflow Settings</div>
    <div className="mini-workspace-title"><strong>{second ? "Automation overview" : "Workflows list"}</strong><span>+ Create workflow</span></div>
    <div className="mini-tabs">All workflows　 Needs review　 Deleted <span>＋ New smart list</span></div>
    <div className="mini-folder">▣　 Support Ticketing System</div>
    {previewWorkflows.map((label,i)=><div className="mini-row" key={label}><span>□　 {String(i+1).padStart(2,"0")}・Support | {label}</span><i>Published</i><span>Jun {i+1}, 2026</span><span>　⋯</span></div>)}
    <div className="mini-pager">Previous　 1　 2　 3　 Next</div>
  </div>;
}
export function WorkflowPreview() {
  return <div className="workflow-preview" aria-hidden="true"><MiniWindow/><MiniWindow second/></div>;
}
export function PlanPreview() {
  return <div className="plan-preview" aria-hidden="true"><small>GoHighLevel build plan</small><strong>The full automation blueprint.</strong><div><i>Intake</i><i>Route</i><i>Resolve</i></div></div>;
}
export function FunnelPreview() {
  return <div className="funnel-preview" aria-hidden="true">
    <div className="funnel-phone phone-back"><small>STUDIO NOIR</small><strong>Layers<br/>in motion.</strong><i/></div>
    <div className="funnel-phone phone-mid"><small>T H E　 E D I T</small><strong>Objects of<br/>meaning</strong><p>Design for everyday living.</p></div>
    <div className="funnel-phone phone-front"><div className="phone-nav">◉ &nbsp; Studio　 <b>● Design journal</b></div><strong>Walk it before<br/>you buy it.</strong><p>Step inside the spaces we create. Discover a different view of home, made for real life.</p><div className="phone-metrics"><span>11</span><span>20yr</span><span>100%</span></div><div className="phone-lines"/></div>
  </div>;
}
export function AgentPreview() {
  return <div className="agent-preview" aria-hidden="true"><div><span><Coffee/> KapeAI <i/></span><span><FileText/> Kape docs</span></div><span><Search/> Kape AI knowledge search</span></div>;
}
export function AppsPreview() {
  return <div className="apps-preview" aria-hidden="true"><div className="app-mini-window">
    <div className="app-mini-rail">≡<br/>⌁<br/>☷<br/>◉<br/>▧<br/>⊕<br/>⚙</div>
    <div className="app-mini-menu"><strong>Altera</strong>{["Workspace","All spaces","Personal","Channels","GitHub","Linear","Calendar","Settings","Collections","Bookmarks"].map((name,i)=><div className={i===4?"mini-active":""} key={name}><i style={{background:["#ddb954","#9d72c8","#5abf89","#6088b2"][i%4]}}/>{name}</div>)}</div>
    <div className="app-mini-detail"><small>⌂　 ▫　 ◌</small><b>◉</b><strong>GitHub</strong><span>Connected　 •　 Workspace</span><hr/><p>OVERVIEW</p><p>Repository activity</p><p>Project settings</p><p>Notification preferences</p><hr/><p>Integrations</p></div>
  </div><div className="app-mini-mobile"><b>9:41</b><strong>Focus</strong><i/><i/><i/></div></div>;
}
