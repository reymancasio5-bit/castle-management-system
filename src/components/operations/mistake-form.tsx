"use client";

import { useState, type FormEvent } from "react";
import { mistakeInputSchema, type Mistake } from "@/lib/domain";
import { isActiveMember, teamLabel } from "@/lib/teams";
import { canManageMistake } from "@/lib/work-access";
import { AttachmentField, useAttachments } from "../attachment-field";
import { useCastle } from "../castle-context";
import { Drawer } from "../work/elements";
import { MemberOptions } from "../work/member-options";
import { localDay } from "../work/work-logic";
import styles from "./register.module.css";

export function MistakeForm({ mistake, onClose }: { mistake?: Mistake; onClose: () => void }) {
  const { workspace, employee, mutate } = useCastle();
  const [memberId, setMemberId] = useState(mistake?.memberId ?? employee.id);
  const draft = useAttachments();
  const [deleting, setDeleting] = useState(false);
  const busy = deleting || draft.pending;
  const [error, setError] = useState("");
  const members = workspace.employees.filter(person =>
    person.id === mistake?.memberId || (isActiveMember(person) && canManageMistake(employee, person.id, person.team)));
  const member = members.find(person => person.id === memberId);
  const team = memberId === mistake?.memberId ? mistake.team : member?.team;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const parsed = mistakeInputSchema.safeParse({
      memberId,
      detail: fields.get("detail"), dateFound: fields.get("dateFound"),
      severity: fields.get("severity"), status: fields.get("status"),
      repeat: fields.get("repeat") === "yes",
      link: fields.get("link") || undefined,
      evidenceLink: fields.get("evidenceLink") || undefined,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setError("");
    if (await draft.save(mistake
      ? { type: "updateMistake", mistakeId: mistake.id, input: parsed.data }
      : { type: "createMistake", input: parsed.data },
      mistake ? "Mistake updated" : "Mistake logged")) onClose();
  }

  async function remove() {
    if (!mistake || !window.confirm("Delete this mistake record? This cannot be undone.")) return;
    setError("");
    setDeleting(true);
    try {
      await mutate({ type: "deleteMistake", mistakeId: mistake.id }, "Mistake deleted");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the mistake.");
      setDeleting(false);
    }
  }

  return <Drawer title={mistake ? "Edit Mistake" : "Log Mistake"} label="Mistake Board" onClose={onClose} compact>
    <form className="cw-form" onSubmit={save}>
      <div className={`cw-field-grid ${styles.mistakeMember}`}>
        <div className="cw-field">
          <label className="cw-field"><span>Responsible Member</span>
            <select required value={memberId} onChange={e => setMemberId(e.target.value)}>
              <MemberOptions people={members} currentId={mistake?.memberId}/>
            </select>
          </label>
          {team && <small>{teamLabel(team)}</small>}
        </div>
        <label className="cw-field"><span>Date Found</span>
          <input type="date" name="dateFound" required defaultValue={mistake?.dateFound ?? localDay()} />
        </label>
      </div>
      <label className="cw-field"><span>Mistake Details</span>
        <textarea name="detail" rows={3} required maxLength={8000} defaultValue={mistake?.detail}
          placeholder="What happened?" />
      </label>
      <div className="cw-field-grid">
        <label className="cw-field"><span>Severity</span>
          <select name="severity" defaultValue={mistake?.severity ?? "Medium"}>
            <option>Low</option><option>Medium</option><option>High</option>
          </select>
        </label>
        <label className="cw-field"><span>Status</span>
          <select name="status" defaultValue={mistake?.status ?? "Open"}>
            <option>Open</option><option>Resolved</option>
          </select>
        </label>
      </div>
      <details className={styles.extraFields} open={!!mistake}>
        <summary>Repeat issue and links</summary>
        <div className="cw-form">
          <label className="cw-field"><span>Repeat Issue</span>
            <select name="repeat" defaultValue={mistake?.repeat ? "yes" : "no"}>
              <option value="no">No</option><option value="yes">Yes</option>
            </select>
          </label>
          <label className="cw-field"><span>Link</span>
            <input type="url" name="link" placeholder="https://…" defaultValue={mistake?.link} />
          </label>
          <label className="cw-field"><span>Evidence / closure link</span>
            <input type="url" name="evidenceLink" placeholder="https://…" defaultValue={mistake?.evidenceLink} />
          </label>
        </div>
      </details>
      <AttachmentField draft={draft} saved={mistake?.itemAttachments}/>
      {(error || draft.error) && <p className="cw-error" role="alert">{error || draft.error}</p>}
      <div className="cw-actions">
        {mistake && <button className="cw-btn cw-overdue" style={{ marginRight: "auto" }} type="button" disabled={busy} onClick={remove}>Delete</button>}
        <button className="cw-btn" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="cw-btn cw-primary" type="submit" disabled={busy}>
          {draft.pending ? "Saving…" : mistake ? "Save Changes" : "Log Mistake"}
        </button>
      </div>
    </form>
  </Drawer>;
}
