"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRightLeft, ChevronRight, ListChecks, RotateCcw, Shield, UserRoundCheck, UserRoundMinus, UserRoundX } from "lucide-react";
import { z } from "zod";
import { requestJson } from "@/lib/api";
import { CastleError, type Command, type Employee } from "@/lib/domain";
import { hasPage, pageIds, pageLabels, type PageAccess } from "@/lib/page-access";
import { canAccessOnboarding, isActiveMember, teamLabel } from "@/lib/teams";
import { transferSummary } from "@/lib/member-transfer";
import { useCastle } from "../castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Avatar } from "../work/elements";
import styles from "./access-dialog.module.css";

const actions = {
  pages: { title: "Page access", icon: ListChecks, help: "Review and change access to individual pages." },
  role: { title: "Change role", icon: Shield, help: "Update workspace permissions." },
  transfer: { title: "Reassign work", icon: ArrowRightLeft, help: "Transfer open assignments and ownership." },
  deactivate: { title: "Deactivate user", icon: UserRoundMinus, help: "Sign out everywhere and pause access." },
  reactivate: { title: "Reactivate user", icon: UserRoundCheck, help: "Restore sign-in with the existing account." },
  remove: { title: "Remove user", icon: UserRoundX, help: "Permanently close this account." },
};
type Action = keyof typeof actions;
const success: Record<Action, string> = {
  pages: "Page access updated",
  role: "Role updated", transfer: "Work reassigned", deactivate: "Access deactivated",
  reactivate: "Access restored", remove: "Access permanently removed",
};

const scopedPages = new Set(["dashboard", "work", "projects", "board", "discussions"]);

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
        <RotateCcw size={14} aria-hidden />Reset to defaults
      </button>
    </div>
    <fieldset disabled={disabled} aria-label="Page permissions">
      {pageIds.map(page => {
        const granted = allowed.includes(page);
        const inherited = value[page] === undefined;
        const limited = inherited && granted && scopedPages.has(page);
        const status = limited ? "Limited" : granted ? "Full access" : "Blocked";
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
    <small>Defaults follow the user’s role and team. Full access to Tasks, Projects or Discussions
      covers the whole workspace for that page. Other pages respect task and project permissions.
      Private boards stay private.</small>
    <small>Personal settings are always available. Only administrators can manage user access.</small>
    {!localAuth && <small>The Messages page requires the authenticated PostgreSQL backend. It stays hidden in this mode.</small>}
  </div>;
}

export function MemberDialog({ person, startOnPages, onClose }: {
  person: Employee; startOnPages?: boolean; onClose: () => void;
}) {
  const { workspace, mode, mutate } = useCastle();
  const [action, setAction] = useState<Action | undefined>(startOnPages ? "pages" : undefined);
  const [pages, setPages] = useState<PageAccess>(person.pageAccess ?? {});
  const [toId, setToId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const target = { employeeId: person.id, revision: person.accessRevision ?? 0 };
  const available: Action[] = isActiveMember(person)
    ? ["pages", "role", "transfer", "deactivate", "remove"] : ["reactivate", "transfer", "remove"];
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
  const ready = !saving && !stale && (!handoff || (preview.isSuccess && !preview.isFetching)) &&
    (action !== "pages" || pageIds.some(page => pages[page] !== person.pageAccess?.[page])) &&
    (!required || (hasWork && !!recipient)) && (!toId || !!recipient) && (action !== "remove" || confirmed);

  function choose(next?: Action) {
    setAction(next);
    setToId("");
    setConfirmed(false);
    setError("");
    setStale(false);
  }
  async function submit() {
    if (!action || !ready) return;
    let command: Command;
    switch (action) {
      case "pages": command = { type: "setPageAccess", ...target, pageAccess: pages }; break;
      case "role": command = { type: "setMemberRole", ...target, role: nextRole }; break;
      case "reactivate": command = { type: "reactivateMember", ...target }; break;
      case "transfer": command = { type: "reassignWork", ...target, expected, toId }; break;
      case "deactivate": command = { type: "deactivateMember", ...target, expected, toId: toId || undefined }; break;
      case "remove": command = { type: "removeMember", ...target, expected, toId: toId || undefined }; break;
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
      <DialogTitle>{action ? actions[action].title : "Manage access"}</DialogTitle>
      <DialogDescription asChild>
        <div className={styles.person}>
          <Avatar person={person} />
          <div><strong>{person.name}</strong> · {person.role}<br/>{person.email}</div>
        </div>
      </DialogDescription>
      {!action ? <div className={styles.options}>
        {available.map(key => {
          const { icon: Icon, title, help } = actions[key];
          return <button key={key} className={key === "remove" ? styles.danger : undefined} onClick={() => choose(key)}>
            <Icon size={19} aria-hidden /><span><strong>{title}</strong><small>{help}</small></span>
            <ChevronRight size={16} aria-hidden />
          </button>;
        })}
      </div> : <div key={action} className={styles.confirm}>
        {action === "pages" && <PageChoices person={person} value={pages} disabled={saving || stale}
          onChange={value => { setPages(value); setError(""); }} />}
        {action === "role" && <p>Change {person.name} from <strong>{person.role}</strong> to <strong>{nextRole}</strong>?
          {nextRole === "Manager" ? " Managers normally manage projects, review work and see team reports." :
            " Employees normally work on their own assignments without management tools."}
          {" "}Custom page settings, team and existing assignments stay the same.</p>}
        {action === "reactivate" && <p>Restore access as <strong>{person.role}</strong> on <strong>
          {teamLabel(person.team)}</strong>?
          They can sign in again with their existing password. Old sessions stay signed out.</p>}
        {action === "deactivate" && <p>Sign out {person.name} on every device and block sign-in, messages and calls.
          You can restore access from <strong>Deactivated users</strong>.</p>}
        {action === "remove" && <p>This closes access permanently. You won’t be able to reactivate this account or reuse its email.
          Past work and conversations will stay in Castle.</p>}
        {action === "transfer" && <p>Move open work to another team member. Completed, live and archived records keep their original owners.</p>}
        {handoff && (preview.isError ? <div role="alert">Couldn’t check open listings. <button className={styles.retry}
          onClick={() => void preview.refetch()}>Try again</button></div> :
          !preview.isSuccess || preview.isFetching ? <p role="status">Checking open work…</p> :
          hasWork ? <>
            <dl className={styles.counts}>
              <div><dt>Tasks</dt><dd>{expected.tasks}</dd></div>
              <div><dt>Projects</dt><dd>{expected.projects}</dd></div>
              <div><dt>Listings</dt><dd>{expected.listings}</dd></div>
            </dl>
            <label className={styles.select}>Reassign open work to
              <select required={required} value={toId} disabled={saving} onChange={e => setToId(e.target.value)}>
                <option value="">{required ? "Choose a team member" : "Keep current assignments"}</option>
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
          I understand this removal is permanent.
        </label>}
        {error && <p className={styles.danger} role="alert">{error}</p>}
        <footer>
          <button disabled={saving} onClick={() => action === "pages" ? onClose() : choose()}>{action === "pages" ? "Cancel" : "Back"}</button>
          <button disabled={!ready} className={action === "remove" || action === "deactivate" ? styles.destructive : styles.primary}
            onClick={() => void submit()}>{saving ? "Saving…" : action === "pages" ? "Save changes" : actions[action].title}</button>
        </footer>
      </div>}
    </DialogContent>
  </Dialog>;
}
