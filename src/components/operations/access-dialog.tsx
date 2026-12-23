"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRightLeft, ChevronRight, Shield, UserRoundCheck, UserRoundMinus, UserRoundX } from "lucide-react";
import { z } from "zod";
import { requestJson } from "@/lib/api";
import { CastleError, type Command, type Employee } from "@/lib/domain";
import { canAccessOnboarding, isActiveMember } from "@/lib/teams";
import { transferSummary } from "@/lib/member-transfer";
import { useCastle } from "../castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Avatar } from "../work/elements";
import styles from "./access-dialog.module.css";

const actions = {
  role: { title: "Change role", icon: Shield, help: "Update workspace permissions." },
  transfer: { title: "Reassign work", icon: ArrowRightLeft, help: "Transfer open assignments and ownership." },
  deactivate: { title: "Deactivate user", icon: UserRoundMinus, help: "Sign out everywhere and pause access." },
  reactivate: { title: "Reactivate user", icon: UserRoundCheck, help: "Restore sign-in with the existing account." },
  remove: { title: "Remove user", icon: UserRoundX, help: "Permanently close this account." },
};
type Action = keyof typeof actions;
const success: Record<Action, string> = {
  role: "Role updated", transfer: "Work reassigned", deactivate: "Access deactivated",
  reactivate: "Access restored", remove: "Access permanently removed",
};

export function MemberDialog({ person, onClose }: { person: Employee; onClose: () => void }) {
  const { workspace, mode, mutate } = useCastle();
  const [action, setAction] = useState<Action>();
  const [toId, setToId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const target = { employeeId: person.id, revision: person.accessRevision ?? 0 };
  const available: Action[] = isActiveMember(person)
    ? ["role", "transfer", "deactivate", "remove"] : ["reactivate", "transfer", "remove"];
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
    <DialogContent className={styles.dialog}>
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
        {action === "role" && <p>Change {person.name} from <strong>{person.role}</strong> to <strong>{nextRole}</strong>?
          {nextRole === "Manager" ? " They’ll be able to manage projects, review work and see team reports." :
            " They’ll lose management tools, task reviews and team reports."} Their team and existing assignments stay the same.</p>}
        {action === "reactivate" && <p>Restore access as <strong>{person.role}</strong> on <strong>{person.team}</strong>?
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
            {expected.listings > 0 && <small>Open listings can only go to the Listing Onboarding Team or an administrator.</small>}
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
          <button disabled={saving} onClick={() => choose()}>Back</button>
          <button disabled={!ready} className={action === "remove" || action === "deactivate" ? styles.destructive : styles.primary}
            onClick={() => void submit()}>{saving ? "Saving…" : actions[action].title}</button>
        </footer>
      </div>}
    </DialogContent>
  </Dialog>;
}
