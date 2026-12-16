"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import { Copy, Mail, Send } from "lucide-react";
import { invitationLink } from "@/lib/api";
import { useCastle } from "../castle-context";
import { Empty, PageHeading, SectionTitle } from "./presentation";
import { prettyDate } from "./metrics";

const accessSummary = {
  Employee: "Overview, My Work, assigned projects, inbox, discussions, assistant and settings.",
  Manager: "Employee tools plus team workload, project task reviews and performance reports for assigned projects.",
};

export function AccessScreen() {
  const { workspace, mutate, mode, localAuth, notify } = useCastle();
  const [role, setRole] = useState<keyof typeof accessSummary>("Employee");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [manualCopy, setManualCopy] = useState<{id: string; link: string}>();
  async function copyLink(id: string) {
    setBusy(true);
    setError("");
    setManualCopy(undefined);
    try {
      const link = await invitationLink(id);
      try {
        await navigator.clipboard.writeText(link);
        notify("Invitation link copied. Share it privately with the recipient.");
      } catch {
        setManualCopy({ id, link });
      }
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create an invitation link."); }
    finally { setBusy(false); }
  }
  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError("");
    try {
      await mutate({ type: "inviteUser", input: {
        name: String(fields.get("name")).trim(), email: String(fields.get("email")).trim(),
        role, projectId: String(fields.get("project")) || undefined,
      } }, mode === "demo" ? "Demo invitation created." : "Invitation created.");
      form.reset();
      setRole("Employee");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create invitation."); }
    finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setBusy(true);
    setError("");
    try { await mutate({ type: "revokeInvitation", invitationId: id }, "Invitation revoked."); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not revoke invitation."); }
    finally { setBusy(false); }
  }
  return <div className="ops-page">
    <PageHeading label="Administration" title="User access">Invite a colleague and choose what they can see and manage.</PageHeading>
    <div className="ops-grid">
      <section className="ops-card"><SectionTitle icon={Send} title="Invite a user" />
        <form className="ops-settings-form" onSubmit={invite}>
          <label>Full name<input name="name" required maxLength={180} autoComplete="off" /></label>
          <label>Email address<input name="email" type="email" required autoComplete="off" /></label>
          <label>Access type<select value={role} onChange={e => setRole(e.target.value as typeof role)}><option>Employee</option><option>Manager</option></select></label>
          <p>{accessSummary[role]}</p>
          <label>Initial project<select name="project"><option value="">Assign later</option>{workspace.projects.filter(p => !p.archived).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {mode === "demo" && <p>Demo invitations stay in this browser. Open an invitation to try the recipient’s view. Email delivery will require a backend.</p>}
          {localAuth && <p className="ops-muted text-sm">After creating the invitation, copy its link and send it privately to the recipient. Castle doesn’t send an email.</p>}
          <button className="ops-btn ops-primary" disabled={busy}>Create invitation</button>
        </form>
      </section>
      <section className="ops-card"><SectionTitle icon={Mail} title="Invitations" />
        {localAuth && workspace.invitations.some(i => i.status === "Pending") &&
          <p className="ops-muted text-sm">Links work once and expire after seven days. Each copy creates a new link and cancels the previous one for that invitation.</p>}
        {workspace.invitations.length === 0 && <Empty>No invitations yet.</Empty>}
        {workspace.invitations.map(i => <article key={i.id} className="invite-row">
          <strong>{i.name}</strong><span>{i.email}</span>
          <small>{i.role} · {i.status} · {prettyDate(i.createdAt)}</small>
          {i.status === "Pending" && <div>{mode === "demo" && <a className="ops-inline" href={`#invite/${i.id}`} target="_blank" rel="noreferrer">Open demo invitation</a>}
            {localAuth && <button className="ops-inline" disabled={busy} onClick={() => void copyLink(i.id)}><Copy size={15} aria-hidden/>Copy invitation link</button>}
            <button className="ops-inline" disabled={busy} onClick={() => void revoke(i.id)}>Revoke</button></div>}
          {i.status === "Pending" && manualCopy?.id === i.id && <>
            <small role="status">Clipboard unavailable. Select and copy the invitation link.</small>
            <input aria-label="Invitation link" readOnly value={manualCopy.link} onFocus={event => event.target.select()} />
          </>}
        </article>)}
      </section>
    </div>{error && <p role="alert" className="ops-error">{error}</p>}
  </div>;
}

export function InvitationLanding({ invitationId }: { invitationId: string }) {
  const { workspace, mutate, navigate, mode } = useCastle();
  const invite = workspace.invitations.find(i => i.id === invitationId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function accept() {
    setBusy(true);
    try {
      await mutate({ type: "acceptInvitation", invitationId });
      navigate("dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not accept invitation.");
      setBusy(false);
    }
  }
  return <main className="invite-landing ops-page"><section className="ops-card">
    <Image src="/images/castle-logo.webp" width={128} height={66} alt="Castle 城堡短租"/>
    {invite?.status === "Pending" ? <>
      <h1>Join {workspace.settings.organization}</h1>
      <p>{invite.name}, you’ve been invited as {invite.role === "Employee" ? "an employee" : "a manager"} using <strong>{invite.email}</strong>.</p>
      <p>{accessSummary[invite.role]}</p>
      {mode === "demo" && <small>Local demo · This tab will open your invited workspace.</small>}
      <button className="ops-btn ops-primary" disabled={busy} onClick={() => void accept()}>Accept invitation</button>
    </> : <><h1>Invitation unavailable</h1><p>{invite ? `This invitation has been ${invite.status.toLowerCase()}.` : "Ask your administrator for a new invitation. Demo invitations open only in the browser where they were created."}</p></>}
    {error && <p role="alert">{error}</p>}
  </section></main>;
}
