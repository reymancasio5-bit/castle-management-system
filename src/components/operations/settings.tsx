"use client";

import { LiquidSwitch } from "../ui/liquid-switch";
import { ThemePicker } from "../appearance";
import { SignOutButton } from "../sign-out-button";
import { BellRing, Building2, Cable, Check, GitFork, PanelsTopLeft, UserRound } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { teamLabel } from "@/lib/teams";
import { useCastle } from "@/components/castle-context";
import { PageHeading, SectionTitle } from "./presentation";
import { N8nIntegration } from "./n8n-integration";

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
  return <section className="ops-card"><SectionTitle icon={UserRound} title="Profile Details" detail="Your name and contact information within Castle."/>
    <form noValidate onSubmit={save} className="ops-settings-form"><label>Display Name<input autoComplete="name" {...register("displayName")} aria-invalid={!!errors.displayName} aria-describedby={errors.displayName ? "ops-name-error" : undefined}/>{errors.displayName && <small id="ops-name-error" className="ops-error" role="alert">{errors.displayName.message}</small>}</label>
    <label>Email Address<input type="email" autoComplete="email" readOnly={localAuth} {...register("email")} aria-invalid={!!errors.email} aria-describedby={errors.email ? "ops-email-error" : undefined}/>{errors.email && <small id="ops-email-error" className="ops-error" role="alert">{errors.email.message}</small>}</label>
    <dl className="ops-record"><div><dt>Role</dt><dd>{employee.role}</dd></div><div><dt>Team</dt><dd>{teamLabel(employee.team)}</dd></div></dl>
    <button className="ops-btn ops-primary" disabled={!isDirty || isSubmitting}><Check size={15}/>{isSubmitting ? "Saving…" : "Save Profile"}</button></form></section>;
}

function Preferences() {
  const {workspace,employee,mutate,mode,localAuth}=useCastle();
  const {register,handleSubmit,reset,formState:{isDirty,isSubmitting}}=useForm({defaultValues:{
    emailNotifications:employee.emailNotifications ?? workspace.settings.emailNotifications,
    desktopNotifications:employee.desktopNotifications ?? workspace.settings.desktopNotifications,
  }});
  const save=handleSubmit(async values => {try {await mutate({type:"updateSettings",input:values},"Notification preferences saved.");reset(values);}catch{/* Shared mutation reports failure. */}});
  return <section className="ops-card"><SectionTitle icon={BellRing} title="Notification Preferences" detail={mode==="demo" ? "Demo mode saves your notification preferences locally." : localAuth ? "Castle saves these preferences. Use the bell in the top right to see your notifications." : "Choose your preferred notification channels."}/>
    <form onSubmit={save} className="ops-settings-form"><label className="ops-check-row"><span><strong>Email Updates</strong><small>Assignment, mention and review emails.</small></span><input type="checkbox" {...register("emailNotifications")}/></label>
    <label className="ops-check-row"><span><strong>Desktop Updates</strong><small>Workspace notifications on your device.</small></span><input type="checkbox" {...register("desktopNotifications")}/></label>
    <button className="ops-btn ops-primary" disabled={!isDirty || isSubmitting}><Check size={15}/>{isSubmitting ? "Saving…" : "Save Preferences"}</button></form></section>;
}

function Organization() {
  const {workspace,mutate}=useCastle();
  const {register,handleSubmit,setError,reset,formState:{errors,isDirty,isSubmitting}}=useForm<OrgValues>({defaultValues:{organization:workspace.settings.organization,teamName:workspace.settings.teamName}});
  const save=handleSubmit(async values => {const result=orgSchema.safeParse(values);
    if (!result.success) {for (const issue of result.error.issues) setError(issue.path[0] as keyof OrgValues,{message:issue.message});return;}
    try {await mutate({type:"updateSettings",input:result.data},"Organization settings saved.");reset(result.data);} catch {/* Shared mutation reports failure. */}
  });
  return <section className="ops-card"><SectionTitle icon={Building2} title="Organization And Team" detail="Workspace names visible to your colleagues."/><form noValidate onSubmit={save} className="ops-settings-form">
    <label>Organization Name<input {...register("organization")} aria-invalid={!!errors.organization}/>{errors.organization && <small className="ops-error" role="alert">{errors.organization.message}</small>}</label>
    <label>Team Name<input {...register("teamName")} aria-invalid={!!errors.teamName}/>{errors.teamName && <small className="ops-error" role="alert">{errors.teamName.message}</small>}</label>
    <button className="ops-btn ops-primary" disabled={!isDirty || isSubmitting}><Check size={15}/>{isSubmitting ? "Saving…" : "Save Organization"}</button></form></section>;
}

function Integrations() {
  const { employee, localAuth } = useCastle();
  const admin = localAuth && employee.role === "Administrator";
  return <section className="ops-card"><SectionTitle icon={Cable} title="Integrations"/>
    {admin ? <N8nIntegration key={employee.id}/> : <div className="ops-integration">
      <span className="ops-icon-tile"><GitFork size={20} aria-hidden/></span>
      <div><h3>n8n</h3><small>Workflow automation</small></div>
      <span className="ops-badge">{localAuth ? "Admin only" : "Not Connected"}</span>
    </div>}
    <div className="ops-integration">
      <span className="ops-icon-tile"><PanelsTopLeft size={20} aria-hidden/></span>
      <div><h3>Plaky</h3><small>Project and task synchronization</small></div>
      <span className="ops-badge">Not Connected</span>
    </div>
  </section>;
}

function SettingsActions() {
  return <div className="ops-actions">
    <ThemePicker/>
    <SignOutButton className="ops-btn"/>
  </div>;
}

export function SettingsScreen({section}:{section?:string}) {
  const {role}=useCastle();
  const tabs=["Profile","Notifications",...(role==="Administrator" ? ["Organization"] : []),"Integrations"];
  const tab=tabs.find(item=>item.toLowerCase()===section)??"Profile";
  function setTab(item:string){
    window.location.assign(item==="Profile"?"#castle/settings":"#castle/settings/"+item.toLowerCase());
  }
  return <div className="ops-page"><PageHeading label="Settings" title="Workspace Settings" action={<SettingsActions/>}>Manage your profile, preferences and workspace connections.</PageHeading>
    <LiquidSwitch className="ops-segment ops-settings-tabs" aria-label="Settings sections">{tabs.map(item=><button key={item} aria-pressed={item===tab} onClick={()=>setTab(item)}>{item}</button>)}</LiquidSwitch>
    {tab==="Profile" ? <Profile/> : tab==="Notifications" ? <Preferences/> : tab==="Organization" && role==="Administrator" ? <Organization/> : <Integrations/>}</div>;
}
