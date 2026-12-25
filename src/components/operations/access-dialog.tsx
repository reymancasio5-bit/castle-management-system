"use client";

import { useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, ChevronRight, KeyRound, ListChecks, RotateCcw, Shield, ShieldCheck, Trash2, UserRoundCheck, UserRoundMinus, UserRoundX } from "lucide-react";
import { z } from "zod";
import { requestJson, setMemberPassword } from "@/lib/api";
import { CastleError, type Command, type Employee } from "@/lib/domain";
import { hasPage, pageIds, pageLabels, type PageAccess } from "@/lib/page-access";
import { newPasswordHint, newPasswordLimits } from "@/lib/password-policy";
import { canAccessOnboarding, isActiveMember, teamLabel } from "@/lib/teams";
import { transferSummary } from "@/lib/member-transfer";
import { useCastle } from "../castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Avatar } from "../work/elements";
import styles from "./access-dialog.module.css";

const actions = {
  pages: { title: "Page Access", icon: ListChecks, help: "Review and change access to individual pages." },
  password: { title: "Set Password", icon: KeyRound, help: "Set a temporary password and sign the user out everywhere." },
  role: { title: "Change Role", icon: Shield, help: "Switch between Employee and Manager." },
  admin: { title: "Make Administrator", icon: ShieldCheck, help: "Grant full workspace access and user management." },
  revokeAdmin: { title: "Remove Admin Access", icon: Shield, help: "Restore the previous role and end active sessions." },
  transfer: { title: "Reassign Work", icon: ArrowRightLeft, help: "Transfer open assignments and ownership." },
  deactivate: { title: "Deactivate User", icon: UserRoundMinus, help: "Sign out everywhere and pause access." },
  reactivate: { title: "Reactivate User", icon: UserRoundCheck, help: "Restore sign-in with the existing account." },
  remove: { title: "Remove User", icon: UserRoundX, help: "End access and transfer any open work." },
  delete: { title: "Delete User", icon: Trash2, help: "Permanently delete this account." },
};
type Action = keyof typeof actions;
export type InitialMemberAction = "pages" | "reactivate" | "delete";
const destructive = new Set<Action>(["remove", "revokeAdmin", "delete"]);
const success: Record<Exclude<Action, "password">, string> = {
  pages: "Page access updated",
  admin: "Administrator access granted",
  revokeAdmin: "Previous role restored",
  role: "Role updated", transfer: "Work reassigned", deactivate: "Access deactivated",
  reactivate: "Access restored", remove: "Access removed", delete: "Account permanently deleted",
};

const scopedPages = new Set(["dashboard", "work", "projects", "board", "sop"]);

function PageChoices({ person, value, onChange, disabled }: {
  person: Employee; value: PageAccess; onChange: (pages: PageAccess) => void; disabled: boolean;
}) {
  const { localAuth } = useCastle();
  const prefix = useId();
  const preview = { ...person, pageAccess: value };
  const allowed = pageIds.filter(page => hasPage(preview, page));
  const changed = pageIds.some(page => value[page] !== undefined);
  return <div className={styles.pages}>
    <p>Check a page to allow all its actions, including editing and deleting where available.
      A dash means limited access. Clear a box to block the page.</p>
    <div className={styles.summary}>
      <strong role="status">{allowed.length} of {pageIds.length} pages allowed</strong>
      <button disabled={disabled || !changed} onClick={() => onChange({})}>
        <RotateCcw size={14} aria-hidden />Reset To Defaults
      </button>
    </div>
    <fieldset disabled={disabled} aria-label="Page permissions">
      {pageIds.map(page => {
        const granted = allowed.includes(page);
        const inherited = value[page] === undefined;
        const limited = inherited && granted && scopedPages.has(page);
        const status = limited ? (page === "sop" ? "View Only" : "Limited") : granted ? "Full Access" : "Blocked";
        const label = pageLabels[page];
        const description = prefix + page;
        return <div key={page} className={styles.permission} data-allowed={granted}>
          <label>
            <input type="checkbox" aria-label={label} aria-describedby={description}
              checked={granted && !limited} ref={el => { if (el) el.indeterminate = limited; }}
              onChange={e => onChange({ ...value, [page]: e.target.checked })} />
            <span>{label}
              <small id={description}>{status} · {inherited ? "Default" : "Custom"}</small>
            </span>
          </label>
          {!inherited && <button aria-label={"Reset " + label + " to default"} title="Use role and team defaults"
            onClick={() => {
              const next = { ...value };
              delete next[page];
              onChange(next);
            }}><RotateCcw size={14} aria-hidden /></button>}
        </div>;
      })}
    </fieldset>
    <small>Defaults follow the user’s role and team. Full access to Tasks or Projects
      covers the whole workspace for that page. Other pages respect task and project permissions.
      Members with Board access can view and edit items on all workspace boards. SOP is read-only by default.</small>
    <small>Personal settings are always available. Only administrators can manage user access.</small>
    {!localAuth && <small>The Messages button appears in the header for members with Messages access in an authenticated PostgreSQL workspace.</small>}
  </div>;
}

export function MemberDialog({ person, initialAction, onClose }: {
  person: Employee; initialAction?: InitialMemberAction; onClose: () => void;
}) {
  const { workspace, mode, mutate, localAuth, employee, notify } = useCastle();
  const client = useQueryClient();
  const [action, setAction] = useState<Action | undefined>(initialAction);
  const title = action === "reactivate" && initialAction ? "Restore Access" : action ? actions[action].title : "Manage Access";
  const closeOnBack = !!initialAction || action === "pages";
  const [pages, setPages] = useState<PageAccess>(person.pageAccess ?? {});
  const [toId, setToId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const target = { employeeId: person.id, revision: person.accessRevision ?? 0 };
  const available: Action[] = person.role === "Administrator" ? ["revokeAdmin"] : isActiveMember(person)
    ? ["pages", "role", "admin", "transfer", "deactivate", "remove"]
    : person.accessStatus === "removed" ? ["reactivate", "delete"] : ["reactivate", "transfer", "remove"];
  if (localAuth && employee.role === "Administrator" && person.role !== "Administrator" && isActiveMember(person)) {
    available.unshift("password");
  }
  const nextRole = person.role === "Employee" ? "Manager" : "Employee";
  const handoff = action === "transfer" || action === "remove" || action === "deactivate";
  const preview = useQuery({
    queryKey: ["access", "preview", mode, person.id, target.revision],
    enabled: handoff, retry: false, gcTime: 0, refetchOnWindowFocus: false,
    queryFn: async () => {
      if (mode === "demo") return (await import("@/lib/onboarding-demo")).demoListingCount(workspace, person.id);
      const data = await requestJson("/api/access", { type: "preview", employeeId: person.id });
      return z.object({ listings: z.number().int().nonnegative() }).parse(data).listings;
    },
  });
  const expected = { ...transferSummary(workspace, person), listings: preview.data ?? 0 };
  const hasWork = expected.tasks + expected.projects + expected.listings > 0;
  const recipients = workspace.employees.filter(p => isActiveMember(p) && p.id !== person.id &&
    (!expected.listings || canAccessOnboarding(p)));
  const recipient = recipients.find(p => p.id === toId);
  const required = action === "transfer" || (action === "remove" && hasWork);
  const reopenedWork = action === "delete" && (expected.tasks > 0 || expected.projects > 0);
  const ready = !saving && !stale && (!handoff || (preview.isSuccess && !preview.isFetching)) &&
    !reopenedWork &&
    (action !== "pages" || pageIds.some(page => pages[page] !== person.pageAccess?.[page])) &&
    (!required || (hasWork && !!recipient)) && (!toId || !!recipient) &&
    (!action || (!destructive.has(action) && action !== "admin") || confirmed);

  function choose(next?: Action) {
    setAction(next);
    setToId("");
    setConfirmed(false);
    setShowPasswords(false);
    setError("");
    setStale(false);
  }
  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password"));
    if (password !== fields.get("confirm")) {
      setError("The passwords do not match.");
      return;
    }
    setShowPasswords(false);
    setSaving(true);
    setError("");
    try {
      // Keep passwords out of the workspace mutation cache.
      await setMemberPassword(target.employeeId, target.revision, password);
      void client.invalidateQueries({ queryKey: ["access", "history"] });
      notify("Temporary password set for " + person.name + ".");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not set the password.");
      if (err instanceof CastleError && [403, 404, 409].includes(err.status)) {
        setStale(true);
        void client.invalidateQueries({ queryKey: ["workspace"] });
      }
    } finally { setSaving(false); }
  }
  async function submit() {
    if (!action || action === "password" || !ready) return;
    let command: Command;
    switch (action) {
      case "pages": command = { type: "setPageAccess", ...target, pageAccess: pages }; break;
      case "role": command = { type: "setMemberRole", ...target, role: nextRole }; break;
      case "admin": command = { type: "grantAdministrator", ...target, confirmed: true }; break;
      case "revokeAdmin": command = { type: "revokeAdministrator", ...target, confirmed: true }; break;
      case "reactivate": command = { type: "reactivateMember", ...target }; break;
      case "transfer": command = { type: "reassignWork", ...target, expected, toId }; break;
      case "deactivate": command = { type: "deactivateMember", ...target, expected, toId: toId || undefined }; break;
      case "remove": command = { type: "removeMember", ...target, expected, toId: toId || undefined }; break;
      case "delete": command = { type: "deleteMember", ...target, confirmed: true }; break;
    }
    setSaving(true);
    setError("");
    try {
      await mutate(command, success[action] + " for " + person.name + ".");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update access.");
      if (err instanceof CastleError && err.status === 409) setStale(true);
    } finally { setSaving(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className={styles.dialog + (action === "pages" ? " " + styles.pageDialog : "")}>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription asChild>
        <div className={styles.person}>
          <Avatar person={person} />
          <div><strong>{person.name}</strong> · {person.role}<br/>{person.email}</div>
        </div>
      </DialogDescription>
      {!action ? <div className={styles.options}>
        {available.map(key => {
          const { icon: Icon, title, help } = actions[key];
          return <button key={key} className={destructive.has(key) ? styles.danger : undefined} onClick={() => choose(key)}>
            <Icon size={19} aria-hidden /><span><strong>{title}</strong><small>{help}</small></span>
            <ChevronRight size={16} aria-hidden />
          </button>;
        })}
      </div> : action === "password" ? <form method="post" className={styles.confirm} onSubmit={savePassword}
        onInput={() => { if (error && !stale) setError(""); }}>
        <p>This signs {person.name} out on every device. Share the temporary password privately.
          They’ll need to change it at their next sign-in.</p>
        <input hidden readOnly name="username" autoComplete="username" value={person.email} />
        <label className={styles.field}>New Password
          <input type={showPasswords ? "text" : "password"} name="password" autoComplete="new-password" autoFocus
            required {...newPasswordLimits} spellCheck={false} autoCapitalize="none"
            aria-describedby="member-password-hint" disabled={!ready} />
        </label>
        <small id="member-password-hint">{newPasswordHint}</small>
        <label className={styles.field}>Confirm Password
          <input type={showPasswords ? "text" : "password"} name="confirm" autoComplete="new-password"
            required {...newPasswordLimits} spellCheck={false} autoCapitalize="none" disabled={!ready} />
        </label>
        <label className={styles.ack}>
          <input type="checkbox" checked={showPasswords} disabled={!ready} onChange={e => setShowPasswords(e.target.checked)} />
          Show passwords
        </label>
        {error && <p className={styles.danger} role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={saving} onClick={() => choose()}>Back</button>
          <button type="submit" className={styles.primary} disabled={!ready}>{saving ? "Saving…" : "Set Password"}</button>
        </footer>
      </form> : <div key={action} className={styles.confirm}>
        {action === "pages" && <PageChoices person={person} value={pages} disabled={saving || stale}
          onChange={value => { setPages(value); setError(""); }} />}
        {action === "role" && <p>Change {person.name} from <strong>{person.role}</strong> to <strong>{nextRole}</strong>?
          {nextRole === "Manager" ? " Managers normally manage projects, review work and see team reports." :
            " Employees normally work on their own assignments without management tools."}
          {" "}Custom page settings, team and existing assignments stay the same.</p>}
        {action === "admin" && <>
          <p><strong>{person.name}</strong> will have the same administrator access as you, including all pages,
            organization settings and user management. Your access stays the same.</p>
          <p>Private conversations stay limited to their participants. You can restore this person’s
            <strong> {person.role}</strong> role later with <strong>Remove Admin Access</strong>.</p>
          <label className={styles.ack}>
            <input type="checkbox" checked={confirmed} disabled={saving || stale} onChange={e => setConfirmed(e.target.checked)} />
            I want to grant full administrator access to {person.email}.
          </label>
        </>}
        {action === "revokeAdmin" && <>
          <p><strong>{person.name}</strong> will return to the <strong>{person.roleBeforeAdmin}</strong> role.
            Their previous page permissions will apply again. Their work and account will stay in Castle.</p>
          <p>They’ll be signed out on all devices. Your administrator access stays the same.</p>
          <label className={styles.ack}>
            <input type="checkbox" checked={confirmed} disabled={saving || stale} onChange={e => setConfirmed(e.target.checked)} />
            I want to remove administrator access for {person.email}.
          </label>
        </>}
        {action === "reactivate" && <>
          <p>Restore access as <strong>{person.role}</strong> on <strong>{teamLabel(person.team)}</strong>?
            Their previous page permissions and conversation history will apply again.
            Reassigned work stays with its current owners.</p>
          {person.pageAccess && [true, false].map(granted => {
            const pages = pageIds.filter(id => person.pageAccess?.[id] === granted);
            return pages.length ? <small key={String(granted)}>{granted ? "Full access to " : "Blocked from "}
              {pages.map(id => pageLabels[id]).join(", ")}</small> : null;
          })}
          {localAuth && <p>They can sign in with their existing email and password. Old sessions stay signed out.</p>}
        </>}
        {action === "deactivate" && <p>Sign out {person.name} on every device and block sign-in, messages and calls.
          You can restore access from <strong>Deactivated Users</strong>.</p>}
        {action === "remove" && <p>This signs {person.name} out everywhere and blocks sign-in.
          Past work and conversations stay in Castle. You can restore this account from <strong>Removed Users</strong>.</p>}
        {action === "delete" && <>
          <p><strong>This permanently deletes {person.name}’s account.</strong> You can’t restore it.
            They’ll need a new invitation to rejoin.</p>
          <p>Shared work and conversations stay in Castle. Access history will show “Deleted user” in place of their name and email.</p>
          {reopenedWork ? <p role="alert" className={styles.danger}>
            Some work has reopened since removal. Reassign it before deleting this account.
          </p> : <label className={styles.ack}>
            <input type="checkbox" checked={confirmed} disabled={saving || stale} onChange={e => setConfirmed(e.target.checked)} />
            I want to permanently delete the account for {person.email}.
          </label>}
        </>}
        {action === "transfer" && <p>Move open work to another team member. Completed, live and archived records keep their original owners.</p>}
        {handoff && (preview.isError ? <div role="alert">Couldn’t check open listings. <button className={styles.retry}
          onClick={() => void preview.refetch()}>Try Again</button></div> :
          !preview.isSuccess || preview.isFetching ? <p role="status">Checking open work…</p> :
          hasWork ? <>
            <dl className={styles.counts}>
              <div><dt>Tasks</dt><dd>{expected.tasks}</dd></div>
              <div><dt>Projects</dt><dd>{expected.projects}</dd></div>
              <div><dt>Listings</dt><dd>{expected.listings}</dd></div>
            </dl>
            <label className={styles.field}>Reassign Open Work To
              <select required={required} value={toId} disabled={saving} onChange={e => setToId(e.target.value)}>
                <option value="">{required ? "Choose A Team Member" : "Keep Current Assignments"}</option>
                {recipients.map(p => <option key={p.id} value={p.id}>{p.name} · {p.email}</option>)}
              </select>
            </label>
            {expected.listings > 0 && <small>Open listings can only go to someone with access to Onboarding Team.</small>}
            {recipient?.role === "Employee" && workspace.tasks.some(t => t.projectId === null && !t.archived && t.status !== "Done" && t.standaloneOwnerId === person.id) &&
              <small>You’ll take over review of standalone tasks that {person.name} oversees.</small>}
            {action === "deactivate" && !recipient && <small>Open work will stay with this account until you reassign it.</small>}
          </> : <p className={styles.none}>No open tasks, projects or listings to reassign.</p>)}
        {action === "remove" && <label className={styles.ack}>
          <input type="checkbox" checked={confirmed} disabled={saving} onChange={e => setConfirmed(e.target.checked)} />
          I want to remove access for {person.email}.
        </label>}
        {error && <p className={styles.danger} role="alert">{error}</p>}
        <footer>
          <button disabled={saving} onClick={() => closeOnBack ? onClose() : choose()}>{closeOnBack ? "Cancel" : "Back"}</button>
          <button disabled={!ready} className={destructive.has(action) || action === "deactivate" ? styles.destructive : styles.primary}
            onClick={() => void submit()}>{saving ? "Saving…" : action === "pages" ? "Save Changes" : title}</button>
        </footer>
      </div>}
    </DialogContent>
  </Dialog>;
}
