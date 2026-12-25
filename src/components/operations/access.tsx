"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import { Copy, Mail, Search, Send, UserPlus, ShieldCheck, History, UsersRound, UserRoundMinus, UserRoundX, ListChecks } from "lucide-react";
import { invitationLink } from "@/lib/api";
import type { Employee, Workspace } from "@/lib/domain";
import { hasPage, pageIds } from "@/lib/page-access";
import { isActiveMember, canAccessOnboarding, canonicalTeam, defaultMemberTeam, teamLabel, ONBOARDING_TEAM, UNASSIGNED_TEAM } from "@/lib/teams";
import { useCastle } from "../castle-context";
import { Avatar } from "../work/elements";
import { Empty, PageHeading, SectionTitle } from "./presentation";
import { prettyDate } from "./metrics";
import { MemberDialog, type InitialMemberAction } from "./access-dialog";
import { AccessHistory } from "./access-history";
import styles from "./access.module.css";

const accessSummary = {
  Employee: "Full access to Overview, Tasks, Projects, Board, Messages, SOP and Assistant. Onboarding Team access follows team membership.",
  Manager: "Full access to all employee pages plus Team and Reports. Onboarding Team access follows team membership.",
};

function teamChoices(workspace: Workspace, people = workspace.employees.filter(isActiveMember)) {
  const teams = new Set(people.map(person => canonicalTeam(person.team)));
  teams.add(canonicalTeam(workspace.settings.teamName));
  teams.delete(ONBOARDING_TEAM);
  teams.delete(UNASSIGNED_TEAM);
  return [UNASSIGNED_TEAM, ...Array.from(teams).sort(), ONBOARDING_TEAM];
}

export function MemberTeamEditor({ person, teams }: { person: Employee; teams?: string[] }) {
  const { employee, workspace, mutate } = useCastle();
  const current = canonicalTeam(person.team);
  const [team, setTeam] = useState(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  if (employee.role !== "Administrator" || !isActiveMember(person)) return null;
  const granted = canAccessOnboarding({ ...person, team });
  const changesAccess = granted !== canAccessOnboarding(person);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || team === current) return;
    setError("");
    setSaving(true);
    try {
      await mutate({ type: "setMemberTeam", employeeId: person.id, revision: person.accessRevision ?? 0, team }, `Team updated for ${person.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update this team.");
    } finally { setSaving(false); }
  }

  return <form className={styles.editor} onSubmit={save}>
    <div className={styles.controls}>
      <select aria-label={`Team for ${person.name}`} disabled={saving} value={team} onChange={event => {
        setTeam(event.target.value);
        setError("");
      }}>
        {(teams ?? teamChoices(workspace)).map(name => <option key={name} value={name}>{teamLabel(name)}</option>)}
      </select>
      <button className={teams ? "ops-btn" + (current !== team ? " ops-primary" : "") : "cw-btn cw-primary"}
        aria-label={`Save team for ${person.name}`} disabled={saving || current === team}>
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
    {changesAccess && <small role="status">Saving {granted ? "grants" : "removes"} access to Onboarding Team.</small>}
    {team !== current && person.role !== "Administrator" && person.pageAccess?.onboarding !== undefined && <small role="status">
      The Onboarding Team page will stay {granted ? "available" : "blocked"} by this user’s page settings.
    </small>}
    {error && <small className={styles.error} role="alert">{error}</small>}
  </form>;
}

function Members({ people, status }: { people: Employee[]; status: NonNullable<Employee["accessStatus"]> }) {
  const { workspace, employee } = useCastle();
  const inactive = status !== "active";
  const removed = status === "removed";
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [selected, setSelected] = useState<{id: string; action?: InitialMemberAction}>();
  const selectedPerson = people.find(p => p.id === selected?.id);
  const teams = teamChoices(workspace, people);
  const query = search.trim().toLowerCase();
  const members = people.filter(person =>
    (!team || canonicalTeam(person.team) === team) &&
    [person.name, person.email, person.role, person.team].some(value => value.toLowerCase().includes(query))
  );
  return <section className={styles.assignments} aria-label={removed ? "Removed accounts" : inactive ? "Deactivated accounts" : "Team assignments"}>
    <div className={styles.filters}>
      <label className={styles.search}>
        <Search size={16} aria-hidden />
        <input type="search" aria-label="Search members" placeholder="Search by name, email or role" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <select aria-label="Filter by team" value={team} onChange={event => setTeam(event.target.value)}>
        <option value="">All Teams</option>
        {teams.map(name => <option key={name} value={name}>{teamLabel(name)}</option>)}
      </select>
      <small role="status">{members.length} of {people.length} {people.length === 1 ? "user" : "users"}</small>
    </div>
    <div className={styles.directory} data-removed={removed}>
      {members.length ? <>
        <div className={styles.columns} aria-hidden>
          <span>User</span><span>{inactive ? "Role" : "Role And Pages"}</span><span>Team</span><span>Access</span>
        </div>
        <ul className={styles.members}>
          {members.map(person => <li key={person.id}>
            <div className={styles.identity}>
              <Avatar person={person} />
              <div>
                <strong>{person.name}</strong>{person.id === employee.id && <small> · You</small>}
                <small>{person.email}</small>
              </div>
            </div>
            <div className={styles.role}>
              <span>{person.role}</span>
              {!inactive && (person.role === "Administrator" ? <small>All Pages</small> :
                <button className={styles.pages} aria-label={"Page Access for " + person.name} aria-haspopup="dialog"
                  onClick={() => setSelected({id:person.id, action:"pages"})}>
                  <ListChecks size={15} aria-hidden />Page Access
                  <span>{pageIds.filter(id => hasPage(person, id)).length}/{pageIds.length}</span>
                </button>)}
            </div>
            {inactive ? <span className={styles.oldTeam}>{teamLabel(person.team)}</span> :
              <MemberTeamEditor key={person.team} person={person} teams={teams} />}
            {person.role === "Administrator" && (inactive || !person.roleBeforeAdmin || person.id === employee.id) ?
              <small className={styles.protected} title="Administrator access is protected">
              <ShieldCheck size={16} aria-hidden />Protected</small> : removed ?
              <div className={styles.removedActions}>
                <button className={"ops-btn " + styles.manage} aria-label={"Restore Access for " + person.name} aria-haspopup="dialog"
                  onClick={() => setSelected({ id: person.id, action: "reactivate" })}>Restore</button>
                <button className={"ops-btn " + styles.deleteUser} aria-label={"Delete User " + person.name} aria-haspopup="dialog"
                  onClick={() => setSelected({ id: person.id, action: "delete" })}>Delete User</button>
              </div> :
              <button className={"ops-btn " + styles.manage} aria-label={"Manage " + person.name} onClick={() => setSelected({id:person.id})}>Manage</button>}
          </li>)}
        </ul>
      </> : <Empty>{!people.length && removed ? "No removed users. Accounts you remove will appear here." :
        !people.length && inactive ? "No deactivated users. Accounts you pause will appear here." : "No users match these filters."}</Empty>}
    </div>
    {selectedPerson && <MemberDialog key={selectedPerson.id + ":" + selectedPerson.accessRevision}
      person={selectedPerson} initialAction={selected?.action} onClose={() => setSelected(undefined)} />}
  </section>;
}

export function AccessScreen({ section }: { section?: string }) {
  const { workspace } = useCastle();
  const groups = {
    active: workspace.employees.filter(isActiveMember),
    deactivated: workspace.employees.filter(p => p.accessStatus === "deactivated"),
    removed: workspace.employees.filter(p => p.accessStatus === "removed"),
  };
  const tabs = [
    { key: "", label: "Active Users", icon: UsersRound, count: groups.active.length },
    { key: "invite", label: "Pending Invitations", icon: Mail, count: workspace.invitations.filter(i => i.status === "Pending").length },
    { key: "deactivated", label: "Deactivated Users", icon: UserRoundMinus, count: groups.deactivated.length },
    { key: "removed", label: "Removed Users", icon: UserRoundX, count: groups.removed.length },
    { key: "history", label: "Access History", icon: History },
  ];
  const current = tabs.find(t => t.key === section)?.key ?? "";
  const status = current === "removed" || current === "deactivated" ? current : "active";
  function invite() {
    window.location.hash = "castle/access/invite";
    window.requestAnimationFrame(() => document.getElementById("invite-email")?.focus());
  }
  return <div className={"ops-page " + styles.page}>
    <PageHeading label="Administration" title="User Access" action={
      <button className="ops-btn ops-primary" onClick={invite}><UserPlus size={17} aria-hidden />Invite A User</button>
    }>Manage roles, teams and page access for {workspace.settings.organization}.</PageHeading>
    <div className={styles.tabs} role="group" aria-label="User access sections">
      {tabs.map(({ key, label, icon: Icon, count }) => <a key={key} href={"#castle/access" + (key ? "/" + key : "")}
        aria-current={current === key ? "page" : undefined}>
        <Icon size={16} aria-hidden />{label}{count !== undefined && <span aria-hidden>{count}</span>}
      </a>)}
    </div>
    {current === "invite" ? <Invitations /> : current === "history" ? <AccessHistory /> :
      <Members key={current} people={groups[status]} status={status} />}
  </div>;
}

function Invitations() {
  const { workspace, mutate, mode, localAuth, notify } = useCastle();
  const [createdEmail, setCreatedEmail] = useState("");
  const [email, setEmail] = useState("");
  const [restoreId, setRestoreId] = useState<string>();
  const normalizedEmail = email.trim().toLowerCase();
  const existing = workspace.employees.find(person => person.email.toLowerCase() === normalizedEmail);
  const pending = workspace.invitations.filter(i => i.status === "Pending");
  const accepted = workspace.invitations.find(i => i.status === "Accepted" && i.email === createdEmail);
  const teams = teamChoices(workspace);
  const defaultTeam = defaultMemberTeam(workspace.settings.teamName);
  const [team, setTeam] = useState(defaultTeam);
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
    if (existing || busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError("");
    try {
      await mutate({ type: "inviteUser", input: {
        name: String(fields.get("name")).trim(), email: normalizedEmail,
        role, team, projectId: String(fields.get("project")) || undefined,
      } }, mode === "demo" ? "Demo invitation created." : "Invitation created.");
      setCreatedEmail(normalizedEmail);
      setEmail("");
      form.reset();
      setRole("Employee");
      setTeam(defaultTeam);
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
  return <>
    <div className="ops-grid">
      <section className="ops-card"><SectionTitle icon={Send} title="New Invitation" />
        <form className={`ops-settings-form ${styles.invite}`} onSubmit={invite}>
          <label>Email Address<input id="invite-email" name="email" type="email" required autoComplete="off" value={email}
            onChange={event => { setEmail(event.target.value); setError(""); setRestoreId(undefined); }} /></label>
          {existing ? isActiveMember(existing) ? <>
            <p role="status"><strong>{existing.name}</strong> already has access with this email.</p>
            <a className="ops-inline" href="#castle/access">View Active Users</a>
          </> : <>
            <p role="status">This email belongs to <strong>{existing.name}</strong>, whose access was {existing.accessStatus}.
              You can restore their existing account without an invitation.</p>
            <button type="button" className="ops-btn ops-primary" disabled={busy} aria-haspopup="dialog"
              onClick={() => setRestoreId(existing.id)}>Restore Access</button>
          </> : <>
            <label>Full Name<input name="name" required maxLength={180} autoComplete="off" /></label>
            <label>Access Type<select value={role} onChange={e => setRole(e.target.value as typeof role)}><option>Employee</option><option>Manager</option></select></label>
            <p className={styles.hint}>{accessSummary[role]}</p>
            <label>Team<select name="team" value={team} onChange={event => setTeam(event.target.value)}>
              {teams.map(name => <option key={name} value={name}>{teamLabel(name)}</option>)}
            </select></label>
            {team === ONBOARDING_TEAM && <p className={styles.hint} role="status">This team grants access to the Onboarding Team page.</p>}
            <label>Initial Project<select name="project"><option value="">Assign Later</option>{workspace.projects.filter(p => !p.archived).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            {mode === "demo" && <p>Demo invitations stay in this browser. Open an invitation to try the recipient’s view. Email delivery will require a backend.</p>}
            {localAuth && <p className="ops-muted text-sm">After creating the invitation, copy its link and send it privately to the recipient. Castle doesn’t email invitations.</p>}
            <button className="ops-btn ops-primary" disabled={busy}>Create Invitation</button>
          </>}
        </form>
        {existing && existing.id === restoreId && !isActiveMember(existing) &&
          <MemberDialog key={existing.id + ":" + existing.accessRevision} person={existing}
            initialAction="reactivate" onClose={() => setRestoreId(undefined)} />}
      </section>
      <section className="ops-card"><SectionTitle icon={Mail} title="Pending Invitations" />
        {localAuth && pending.length > 0 &&
          <p className="ops-muted text-sm">Links work once and expire after seven days. Each copy creates a new link and cancels the previous one for that invitation.</p>}
        {accepted && <article className="invite-row" role="status">
          <strong>{accepted.name} · Accepted</strong><a className="ops-inline" href="#castle/access">View Active Users</a>
        </article>}
        {!pending.length && !accepted && <Empty>No pending invitations.</Empty>}
        {pending.map(i => <article key={i.id} className="invite-row">
          <strong>{i.name}</strong><span>{i.email}</span>
          <small>{i.role} · {teamLabel(i.team ?? defaultTeam)} · {i.status} · {prettyDate(i.createdAt)}</small>
          {i.status === "Pending" && <div>{mode === "demo" && <a className="ops-inline" href={`#invite/${i.id}`} target="_blank" rel="noreferrer">Open Demo Invitation</a>}
            {localAuth && <button className="ops-inline" disabled={busy} onClick={() => void copyLink(i.id)}><Copy size={15} aria-hidden/>Copy Invitation Link</button>}
            <button className="ops-inline" disabled={busy} onClick={() => void revoke(i.id)}>Revoke</button></div>}
          {i.status === "Pending" && manualCopy?.id === i.id && <>
            <small role="status">Clipboard unavailable. Select and copy the invitation link.</small>
            <input aria-label="Invitation link" readOnly value={manualCopy.link} onFocus={event => event.target.select()} />
          </>}
        </article>)}
      </section>
    </div>{error && <p role="alert" className="ops-error">{error}</p>}
  </>;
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
      {invite.team && invite.team !== UNASSIGNED_TEAM && <p>Your team will be <strong>{teamLabel(invite.team)}</strong>.</p>}
      {mode === "demo" && <small>Local demo · This tab will open your invited workspace.</small>}
      <button className="ops-btn ops-primary" disabled={busy} onClick={() => void accept()}>Accept Invitation</button>
    </> : <><h1>Invitation Unavailable</h1><p>{invite ? `This invitation has been ${invite.status.toLowerCase()}.` : "Ask your administrator for a new invitation. Demo invitations open only in the browser where they were created."}</p></>}
    {error && <p role="alert">{error}</p>}
  </section></main>;
}
