"use client";

import { useState } from "react";
import { LiquidSwitch } from "../ui/liquid-switch";
import { Appearance, ThemePicker } from "../appearance";
import { BellRing, Building2, Cable, Check, GitFork, LogOut, PanelsTopLeft, UserRound } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useCastle } from "@/components/castle-context";
import { changeSession } from "@/lib/api";
import { PageHeading, SectionTitle } from "./presentation";

const profileSchema = z.object({displayName:z.string().trim().min(1,"Enter your name.").max(180),email:z.string().trim().email("Enter a valid email address.")});
const orgSchema = z.object({organization:z.string().trim().min(1,"Enter an organization name.").max(180),teamName:z.string().trim().min(1,"Enter a team name.").max(180)});
type ProfileValues = z.infer<typeof profileSchema>;
type OrgValues = z.infer<typeof orgSchema>;

function Profile() {
  const {employee,mutate,localAuth}=useCastle();
  const {register,handleSubmit,setError,reset,formState:{errors,isSubmitting,isDirty}}=useForm<ProfileValues>({defaultValues:{displayName:employee.name,email:employee.email}});
  const save=handleSubmit(async values => {
    const result=profileSchema.safeParse(values);
    if (!result.success) { for (const issue of result.error.issues) setError(issue.path[0] as keyof ProfileValues,{message:issue.message});return; }
    const input=localAuth ? {displayName:result.data.displayName} : result.data;
    try {await mutate({type:"updateSettings",input},"Profile updated.");reset(result.data);} catch { /* Error toast comes from the shared mutation. */ }
  });
  return <section className="ops-card"><SectionTitle icon={UserRound} title="Profile details" detail="Your name and contact information within Castle."/>
    <form noValidate onSubmit={save} className="ops-settings-form"><label>Display name<input autoComplete="name" {...register("displayName")} aria-invalid={!!errors.displayName} aria-describedby={errors.displayName ? "ops-name-error" : undefined}/>{errors.displayName && <small id="ops-name-error" className="ops-error" role="alert">{errors.displayName.message}</small>}</label>
    <label>Email address<input type="email" autoComplete="email" readOnly={localAuth} {...register("email")} aria-invalid={!!errors.email} aria-describedby={errors.email ? "ops-email-error" : undefined}/>{errors.email && <small id="ops-email-error" className="ops-error" role="alert">{errors.email.message}</small>}</label>
    <dl className="ops-record"><div><dt>Role</dt><dd>{employee.role}</dd></div><div><dt>Team</dt><dd>{employee.team}</dd></div></dl>
    <button className="ops-btn ops-primary" disabled={!isDirty || isSubmitting}><Check size={15}/>{isSubmitting ? "Saving…" : "Save profile"}</button></form></section>;
}

function Preferences() {
  const {workspace,employee,mutate,mode,localAuth}=useCastle();
  const {register,handleSubmit,reset,formState:{isDirty,isSubmitting}}=useForm({defaultValues:{
    emailNotifications:employee.emailNotifications ?? workspace.settings.emailNotifications,
    desktopNotifications:employee.desktopNotifications ?? workspace.settings.desktopNotifications,
  }});
  const save=handleSubmit(async values => {try {await mutate({type:"updateSettings",input:values},"Notification preferences saved.");reset(values);}catch{/* Shared mutation reports failure. */}});
  return <section className="ops-card"><SectionTitle icon={BellRing} title="Notification preferences" detail={mode==="demo" ? "Demo mode saves your notification preferences locally." : localAuth ? "Castle saves these preferences. For now, updates appear only in your inbox." : "Choose your preferred notification channels."}/>
    <form onSubmit={save} className="ops-settings-form"><label className="ops-check-row"><span><strong>Email updates</strong><small>Assignment, mention and review emails.</small></span><input type="checkbox" {...register("emailNotifications")}/></label>
    <label className="ops-check-row"><span><strong>Desktop updates</strong><small>Workspace notifications on your device.</small></span><input type="checkbox" {...register("desktopNotifications")}/></label>
    <button className="ops-btn ops-primary" disabled={!isDirty || isSubmitting}><Check size={15}/>{isSubmitting ? "Saving…" : "Save preferences"}</button></form></section>;
}

function Organization() {
  const {workspace,mutate}=useCastle();
  const {register,handleSubmit,setError,reset,formState:{errors,isDirty,isSubmitting}}=useForm<OrgValues>({defaultValues:{organization:workspace.settings.organization,teamName:workspace.settings.teamName}});
  const save=handleSubmit(async values => {const result=orgSchema.safeParse(values);
    if (!result.success) {for (const issue of result.error.issues) setError(issue.path[0] as keyof OrgValues,{message:issue.message});return;}
    try {await mutate({type:"updateSettings",input:result.data},"Organization settings saved.");reset(result.data);} catch {/* Shared mutation reports failure. */}
  });
  return <section className="ops-card"><SectionTitle icon={Building2} title="Organization and team" detail="Workspace names visible to your colleagues."/><form noValidate onSubmit={save} className="ops-settings-form">
    <label>Organization name<input {...register("organization")} aria-invalid={!!errors.organization}/>{errors.organization && <small className="ops-error" role="alert">{errors.organization.message}</small>}</label>
    <label>Team name<input {...register("teamName")} aria-invalid={!!errors.teamName}/>{errors.teamName && <small className="ops-error" role="alert">{errors.teamName.message}</small>}</label>
    <button className="ops-btn ops-primary" disabled={!isDirty || isSubmitting}><Check size={15}/>{isSubmitting ? "Saving…" : "Save organization"}</button></form></section>;
}

function Integrations() {
  return <section className="ops-card"><SectionTitle icon={Cable} title="Integrations" detail="These integrations are currently unavailable."/>
    {[{name:"n8n",description:"Workflow automation",icon:GitFork},{name:"Plaky",description:"Project and task synchronization",icon:PanelsTopLeft}].map(({name,description,icon:Icon}) => <div className="ops-integration" key={name}><span className="ops-icon-tile"><Icon size={20}/></span><div><h3>{name}</h3><small>{description}</small></div><span className="ops-badge">Not connected</span></div>)}</section>;
}

function SettingsActions() {
  const { localAuth, notify } = useCastle();
  const [signingOut, setSigningOut] = useState(false);
  async function signOut() {
    setSigningOut(true);
    try {
      await changeSession({ type: "logout" });
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not sign out. Please try again.");
      setSigningOut(false);
    }
  }
  return <div className="ops-actions">
    <ThemePicker/>
    {localAuth && <button type="button" className="ops-btn" disabled={signingOut} onClick={signOut}>
      <LogOut size={16} aria-hidden/>{signingOut ? "Signing out…" : "Sign out"}
    </button>}
  </div>;
}

export function SettingsScreen({section}:{section?:string}) {
  const {role}=useCastle();
  const tabs=["Profile","Appearance","Notifications",...(role==="Administrator" ? ["Organization"] : []),"Integrations"];
  const tab=tabs.find(item=>item.toLowerCase()===section)??"Profile";
  function setTab(item:string){
    window.location.assign(item==="Profile"?"#castle/settings":"#castle/settings/"+item.toLowerCase());
  }
  return <div className="ops-page"><PageHeading label="Settings" title="Workspace settings" action={<SettingsActions/>}>Manage your profile, preferences and workspace connections.</PageHeading>
    <LiquidSwitch className="ops-segment ops-settings-tabs" aria-label="Settings sections">{tabs.map(item=><button key={item} aria-pressed={item===tab} onClick={()=>setTab(item)}>{item}</button>)}</LiquidSwitch>
    {tab==="Profile" ? <Profile/> : tab==="Appearance" ? <Appearance/> : tab==="Notifications" ? <Preferences/> : tab==="Organization" && role==="Administrator" ? <Organization/> : <Integrations/>}</div>;
}
