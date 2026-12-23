"use client";

import { pageRole } from "@/lib/page-access";

import { useState, type FormEvent } from "react";
import { mistakeInputSchema, type Mistake } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { useCastle } from "../castle-context";
import { Drawer } from "../work/elements";
import { MemberOptions } from "../work/member-options";
import { accessibleProjects, localDay } from "../work/work-logic";

export function MistakeForm({ mistake, onClose }: { mistake?: Mistake; onClose: () => void }) {
  const { workspace, employee, mutate } = useCastle();
  const role = pageRole(employee,"dashboard");
  const projects = accessibleProjects(workspace.projects, pageRole(employee,"projects"), employee.id);
  const [projectId, setProjectId] = useState(mistake?.projectId ?? projects[0]?.id ?? "");
  const [memberId, setMemberId] = useState(mistake?.memberId ?? employee.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const project = projects.find(p => p.id === projectId);
  const currentId = projectId === mistake?.projectId ? mistake.memberId : undefined;
  const members = role === "Employee" ? [employee] : workspace.employees.filter(person =>
    person.id === currentId || (isActiveMember(person) && (project?.ownerId === person.id || project?.memberIds.includes(person.id))));
  const selectedMember = members.some(person => person.id === memberId) ? memberId : "";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const parsed = mistakeInputSchema.safeParse({
      projectId, memberId: selectedMember,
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
    setBusy(true);
    try {
      if (mistake) {
        await mutate({ type: "updateMistake", mistakeId: mistake.id, input: parsed.data }, "Mistake updated");
      } else {
        await mutate({ type: "createMistake", input: parsed.data }, "Mistake logged");
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the mistake.");
      setBusy(false);
    }
  }

  async function remove() {
    if (!mistake || !window.confirm("Delete this mistake record? This cannot be undone.")) return;
    setError("");
    setBusy(true);
    try {
      await mutate({ type: "deleteMistake", mistakeId: mistake.id }, "Mistake deleted");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the mistake.");
      setBusy(false);
    }
  }

  return <Drawer title={mistake ? "Edit mistake" : "Log mistake"} label="Mistake board" onClose={onClose} compact>
    <form className="cw-form" onSubmit={save}>
      <div className="cw-field-grid">
        <label className="cw-field"><span>Project</span>
          <select required value={project?.id ?? ""} onChange={e => setProjectId(e.target.value)}>
            {!project && <option value="">Choose a project</option>}
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="cw-field"><span>Responsible member</span>
          <select required value={selectedMember} onChange={e => setMemberId(e.target.value)}>
            {!selectedMember && <option value="">Choose a member</option>}
            <MemberOptions people={members} currentId={currentId}/>
          </select>
        </label>
      </div>
      <label className="cw-field"><span>Root cause detail</span>
        <textarea name="detail" rows={3} required maxLength={8000} defaultValue={mistake?.detail}
          placeholder="What went wrong and why?" />
      </label>
      <div className="cw-field-grid">
        <label className="cw-field"><span>Date found</span>
          <input type="date" name="dateFound" required defaultValue={mistake?.dateFound ?? localDay()} />
        </label>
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
        <label className="cw-field"><span>Repeat issue</span>
          <select name="repeat" defaultValue={mistake?.repeat ? "yes" : "no"}>
            <option value="no">No</option><option value="yes">Yes</option>
          </select>
        </label>
      </div>
      <label className="cw-field"><span>Link</span>
        <input type="url" name="link" placeholder="https://…" defaultValue={mistake?.link} />
      </label>
      <label className="cw-field"><span>Evidence / closure link</span>
        <input type="url" name="evidenceLink" placeholder="https://…" defaultValue={mistake?.evidenceLink} />
      </label>
      {!projects.length && <p className="cw-muted">Join a project to log a mistake.</p>}
      {error && <p className="cw-error" role="alert">{error}</p>}
      <div className="cw-actions">
        {mistake && <button className="cw-btn cw-overdue" style={{ marginRight: "auto" }} type="button" disabled={busy} onClick={remove}>Delete</button>}
        <button className="cw-btn" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="cw-btn cw-primary" type="submit" disabled={busy || !projects.length}>
          {mistake ? "Save changes" : "Log mistake"}
        </button>
      </div>
    </form>
  </Drawer>;
}
