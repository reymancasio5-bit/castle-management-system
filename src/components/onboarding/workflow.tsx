import { useId, useState } from "react";
import { Check, ChevronDown, CircleAlert, Flag } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useCastle } from "@/components/castle-context";
import { formatDay } from "../work/work-logic";
import type { Listing, ListingInput, TeamMember } from "@/lib/onboarding";
import {
  activeChecks, blankTask, businessDate, checklist, deadline, guidebookVerification, isWaiting, issueTypes, lead, milestones, onboardingToday,
  phaseOwner, phases, progressStates, reviewerId, schedule, stages, stageProgress, taskProgress, worstRisk,
  type Issue, type Plan, type TaskState,
} from "@/lib/onboarding-plan";
import s from "./listing-panel.module.css";
import w from "./workflow.module.css";

type Controls = { input: ListingInput; people: TeamMember[]; change: (patch: Partial<ListingInput>) => void };
type Patch = (next: Partial<Plan>) => void;
const ownerOptions = (people: TeamMember[]) => people.map(p => <option key={p.id} value={p.id}>{p.name}</option>);

export function PlanFields({ input, change, people }: Controls) {
  const { employee } = useCastle();
  const { plan } = input;
  const isLead = employee.id === lead(people)?.id;
  const set: Patch = patch => {
    const next = { ...plan, ...patch };
    change({ plan: next, targetDate: !input.targetDate || input.targetDate === deadline(plan, 5) ? deadline(next, 5) : input.targetDate });
  };
  return <>
    <div className={s.pair}>
      <label className={s.field}>Sales form completed
        <input type="date" required value={plan.start} disabled={input.stage !== "Intake" && !isLead}
          onChange={e => { if (e.target.value) set({ start: e.target.value }); }}/>
      </label>
      <label className={s.field}>Preparation deadline
        <input type="date" value={plan.prepDeadline || deadline(plan, 1)} disabled={!isLead}
          onChange={e => set({ prepDeadline: e.target.value })}/>
      </label>
    </div>
    <small className={s.hint}>The Zoho or Airtable Sales form starts a 14-business-day plan. {lead(people)?.name || "The onboarding lead"} can adjust preparation.</small>
    <label className={s.field}>Extension request
      <input maxLength={1000} placeholder="Reason and requested date, if needed" value={plan.extension} onChange={e => set({ extension: e.target.value })}/>
    </label>
    <div className={s.pair}>
      <Licence plan={plan} set={set}/>
      <label className={s.field}>First guest check-in<input type="date" value={plan.checkIn} onChange={e => set({ checkIn: e.target.value })}/></label>
    </div>
    {(plan.licence === "Submitted" || plan.licence === "Approved") && <>
      <div className={s.pair}>
        <label className={s.field}>Licence follow-up<input type="date" value={plan.licenceFollowUp} onChange={e => set({ licenceFollowUp: e.target.value })}/></label>
        <label className={s.field}>Renewal date<input type="date" value={plan.renewal} onChange={e => set({ renewal: e.target.value })}/></label>
      </div>
      <small className={s.hint}>Government processing time is separate from the application submission deadline.</small>
    </>}
  </>;
}
function Licence({ plan, set }: { plan: Plan; set: Patch }) {
  return <label className={s.field}>STR licence
    <select value={plan.licence} onChange={e => set({ licence: e.target.value as Plan["licence"] })}>
      {["To assess", "Not required", "Required", "Submitted", "Approved"].map(value => <option key={value}>{value}</option>)}
    </select>
  </label>;
}

export function Risk({ listing, today }: { listing: Listing; today: string }) {
  const { level, reason } = worstRisk(listing, today);
  return <span className={w.risk} data-level={level} title={reason} aria-label={level + " risk · " + reason}>{level}</span>;
}

export function RiskIndicator({ listing, today }: { listing: Listing; today: string }) {
  const { level, reason } = worstRisk(listing, today);
  const description = useId();
  const [visible, setVisible] = useState(false);
  return <>
    <button type="button" className={w.risk + " " + w.indicator} data-level={level}
      aria-label={level + " risk"} aria-describedby={description}
      onMouseEnter={() => setVisible(true)} onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)} onBlur={() => setVisible(false)}
      onClick={event => { event.stopPropagation(); setVisible(true); }}
      onKeyDown={event => { if (event.key === "Escape") setVisible(false); }}/>
    <span id={description} role="tooltip" className={w.tooltip} hidden={!visible}>{reason}</span>
  </>;
}

function taskPatch(input: ListingInput, key: string, task: TaskState) {
  const complete = input.checklist.filter(id => id !== key);
  if (task.status === "Completed") complete.push(key);
  const plan = { ...input.plan, tasks: { ...input.plan.tasks, [key]: task } };
  if (key === "licence" && task.status === "Completed" && plan.licence !== "Approved") plan.licence = "Submitted";
  return { checklist: complete, plan };
}

function TaskDialog({ input, people, change, step, close }: Controls & { step: typeof checklist[number]; close: () => void }) {
  const [task, update] = useState(taskProgress(input, step.id));
  const waiting = isWaiting(task.status);
  const original = taskProgress(input, step.id).ownerId;
  const specialistOnly = step.id === guidebookVerification;
  const owner = specialistOnly ? input.assigneeId : (waiting ? original : task.ownerId) || phaseOwner(input, step.phase, people);
  function save() {
    change(taskPatch(input, step.id, { ...task, ownerId: owner, ...(!waiting && { expected: "", followUp: "" }) }));
    close();
  }
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className={s.confirm}>
      <DialogTitle>Task progress</DialogTitle>
      <DialogDescription>{step.label}</DialogDescription>
      <form className={w.edit} onSubmit={event => { event.preventDefault(); event.stopPropagation(); save(); }}>
        <label className={s.field}>Progress status<select value={task.status} onChange={e => update({ ...task, status: e.target.value as TaskState["status"] })}>
          {progressStates.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label className={s.field}>Responsible person<select value={owner} disabled={waiting || specialistOnly} onChange={e => update({ ...task, ownerId: e.target.value })}>
          {!owner && <option value="" disabled>{waiting ? "No specialist assigned" : "Choose a person"}</option>}
          {ownerOptions(people)}
        </select></label>
        {waiting && !specialistOnly && <p className={s.hint}>{owner ? "The original assignee remains responsible for follow-up." :
          "Assign an onboarding specialist to take responsibility for follow-up."}</p>}
        {(waiting || task.status === "On Hold") && <label className={s.field}>
          {waiting ? "Reason for waiting" : "Hold approval and reason"}
          <textarea required maxLength={1000} rows={2} value={task.reason} onChange={e => update({ ...task, reason: e.target.value })}/>
        </label>}
        {waiting && <div className={s.pair}>
          <label className={s.field}>Expected completion<input required type="date" value={task.expected} onChange={e => update({ ...task, expected: e.target.value })}/></label>
          <label className={s.field}>Next follow-up<input required type="date" value={task.followUp} onChange={e => update({ ...task, followUp: e.target.value })}/></label>
        </div>}
        <label className={s.field}>Follow-up note<textarea rows={2} maxLength={1000} value={task.note} onChange={e => update({ ...task, note: e.target.value })}/></label>
        <button type="submit" className={s.primary}>Apply progress</button>
      </form>
    </DialogContent>
  </Dialog>;
}

export function Workflow({ input, people, change, listing }: Controls & { listing?: Listing }) {
  const { employee } = useCastle();
  const phase = Math.min(5, stages.indexOf(input.stage));
  const [selected, select] = useState<number | null>(null);
  const [editing, edit] = useState<typeof checklist[number]>();
  const [correction, setCorrection] = useState("");
  const open = selected ?? phase;
  const { plan } = input;
  const locked = input.stage === "Live" || !!listing?.archived;
  const today = onboardingToday();
  const steps = activeChecks(plan);
  const count = steps.filter(step => input.checklist.includes(step.id)).length;
  const set: Patch = patch => change({ plan: { ...plan, ...patch } });
  const reviewer = reviewerId(plan, people);
  const specialist = people.find(person => person.id === input.assigneeId);
  const started = listing?.prepStarted || businessDate(plan.start, 1);
  const risk = listing && worstRisk(listing, today);
  return <section className={s.section} data-complete={count === steps.length}>
    <div className={s.row}>
      <h3>Onboarding checklist</h3>
      <span className={s.count}>{count} / {steps.length} complete</span>
    </div>
    <progress aria-label="Launch checklist progress" value={count} max={steps.length}/>
    {plan.priorHandover && <p className={s.hint}>This handover was completed under the previous checklist. Original checks are preserved.</p>}
    <div className={w.summary}>
      <strong>{stageProgress(input)}</strong>
      {listing && !listing.archived && <><Risk listing={listing} today={today}/><span>{risk?.reason}</span></>}
    </div>
    {plan.correction && <div className={w.callout}>
      <strong>Corrections required</strong><p>{plan.correction}</p>
      <button type="button" className={s.button} disabled={locked} onClick={() => change({ stage: "Listing Verification", plan: { ...plan, correction: "" } })}>Resubmit for verification</button>
    </div>}
    {plan.extension && <p className={w.callout}>Extension requested · {plan.extension}</p>}
    <div className={w.timeline}>
      {phases.map((name, i) => {
        const active = i === open;
        const group = steps.filter(step => step.phase === i);
        const complete = group.filter(step => input.checklist.includes(step.id)).length;
        const owner = people.find(p => p.id === (i === 4 ? reviewer : phaseOwner(input, i, people)));
        const due = deadline(plan, i, listing?.approvedOn);
        return <div className={w.stage} key={name} data-active={active}>
          <button className={w.phase} type="button" aria-expanded={active} onClick={() => select(active ? -1 : i)}>
            <b data-done={complete === group.length}>{complete === group.length ? <Check size={14}/> : i + 1}</b>
            <span>{name}<small>{schedule[i].days} · {formatDay(due)}</small></span>
            <small>{complete}/{group.length}</small><ChevronDown size={15}/>
          </button>
          {active && <div className={w.contents}>
            <div><strong>{schedule[i].owner}{(owner || input.assigneeId) && " · " + (owner?.name || "Unassigned")}</strong>
              <p>{schedule[i].trigger}</p>
            </div>
            {i === 4 && !reviewer && <p className={w.callout}>No active reviewer is available. Contact an administrator.</p>}
            {i < 2 && !locked && <Licence plan={plan} set={set}/>}
            {i === 1 && <details className={w.milestones} open={input.stage === name}>
              <summary>Preparation checkpoints · {plan.checkpoints.length}/5</summary>
              {milestones.map(m => {
                const day = businessDate(started, m.day - 1);
                const done = plan.checkpoints.includes(m.day);
                return <label key={m.day} data-due={!done && day <= today}>
                  <input type="checkbox" checked={done} disabled={locked}
                    onChange={() => set({ checkpoints: done ? plan.checkpoints.filter(d => d !== m.day) : [...plan.checkpoints, m.day] })}/>
                  <span><b>Day {m.day} · {formatDay(day)}</b> {m.label}</span>
                </label>;
              })}
              {businessDate(started, 6) <= today && complete !== group.length &&
                <p>Report remaining work under Issue reports or request an extension in Edit Listing.</p>}
            </details>}
            {group.map(step => {
              const task = taskProgress(input, step.id);
              const checked = task.status === "Completed";
              const specialistOnly = step.id === guidebookVerification;
              const disabled = locked || (i === 4 && employee.id !== (specialistOnly ? specialist?.id : reviewer));
              return <div key={step.id} className={w.task}>
                <label>
                  <input name="checklist" type="checkbox" checked={checked} disabled={disabled}
                    onChange={() => change(taskPatch(input, step.id, { ...task, status: checked ? "Not Started" : "Completed" }))}/>
                  <span>{step.label}</span>
                </label>
                <button type="button" disabled={disabled} data-done={checked} aria-label={"Progress for " + step.label} onClick={() => edit(step)}>
                  {task.status}<ChevronDown size={13}/>
                </button>
                {specialistOnly && !isWaiting(task.status) && <small>Onboarding Specialist · {specialist?.name || "Unassigned"}</small>}
                {isWaiting(task.status) && <small>{people.find(p => p.id === task.ownerId)?.name || owner?.name} · {task.reason} · Follow up {formatDay(task.followUp)} · Expected {formatDay(task.expected)}</small>}
                {task.status === "On Hold" && <small>{task.reason}</small>}
                {task.note && <small>{task.note}</small>}
              </div>;
            })}
            <p className={w.criteria}><strong>Completion criteria</strong> {schedule[i].done}</p>
            {!locked && i === 4 && input.stage === name && employee.id === reviewer && <>
              <label className={s.field}>Failed verification items<textarea rows={2} maxLength={1000} value={correction} onChange={e => setCorrection(e.target.value)}/></label>
              <button type="button" className={s.button} disabled={!correction.trim()} onClick={() => {
                const tasks = { ...plan.tasks };
                const reset = group.filter(step => step.id !== guidebookVerification);
                for (const step of reset) tasks[step.id] = blankTask;
                change({ stage: "Listing Creation", checklist: input.checklist.filter(id => !reset.some(step => step.id === id)),
                  plan: { ...plan, correction, tasks } });
              }}>Return for correction</button>
            </>}
            {!locked && phase === i && !plan.correction && <button type="button" className={s.primary}
              onClick={() => { select(null); change({ stage: stages[i + 1] }); }}>
              {i === 5 ? "Complete handover" : "Continue to " + stages[i + 1]}
            </button>}
          </div>}
        </div>;
      })}
    </div>
    {editing && <TaskDialog input={input} change={change} people={people} step={editing} close={() => edit(undefined)}/>}
  </section>;
}

export function IssueReports({ input, change, people, archived }: Controls & { archived: boolean }) {
  const { employee } = useCastle();
  const [draft, setDraft] = useState<Issue>();
  const issues = input.plan.issues;
  const original = issues.find(issue => issue.id === draft?.id);
  const field = (key: "cause" | "actions" | "next") => ({
    required: true, maxLength: 1000, rows: 2, value: draft?.[key] || "",
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => draft && setDraft({ ...draft, [key]: e.target.value }),
  });
  return <section className={s.section}>
    <div className={s.row}>
      <h3>Issue reports · {issues.filter(i => i.status !== "Closed").length} active</h3>
      <button type="button" className={s.button} disabled={archived} onClick={() => setDraft({
        id: crypto.randomUUID(), severity: "Major", status: "Open", significant: false, cause: "", actions: "", next: "",
        estimated: "", ownerId: input.assigneeId, assistance: "No",
      })}><Flag size={14}/> Report issue</button>
    </div>
    <p className={s.hint}>Report risks to launch or the owner relationship immediately. Follow each issue through resolution and closure.</p>
    {issues.map(issue => <button key={issue.id} type="button" className={w.issue} onClick={() => setDraft(issue)}>
      <strong><CircleAlert size={14}/> {issue.severity} · {issue.status}</strong>
      <span>{issue.cause}</span><small>{people.find(p => p.id === issue.ownerId)?.name} · {formatDay(issue.estimated)}</small>
    </button>)}
    {draft && <Dialog open onOpenChange={open => { if (!open) setDraft(undefined); }}>
      <DialogContent className={s.confirm}>
        <DialogTitle>{original ? "Update issue" : "Report issue"}</DialogTitle>
        <DialogDescription>{issueTypes[draft.severity]}</DialogDescription>
        <form className={w.edit} onSubmit={event => {
          event.preventDefault();
          change({ plan: { ...input.plan, issues: [draft, ...issues.filter(i => i.id !== draft.id)] } });
          setDraft(undefined);
        }}>
          <fieldset className={w.edit} disabled={archived}>
          <div className={s.pair}>
            <label className={s.field}>Severity<select value={draft.severity} onChange={e => setDraft({ ...draft, severity: e.target.value as Issue["severity"], status: "Open" })}>
              {Object.keys(issueTypes).map(value => <option key={value}>{value}</option>)}
            </select></label>
            <label className={s.field}>Report status<select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as Issue["status"] })}>
              <option>Open</option>
              {draft.severity === "Minor" && (lead(people)?.id === employee.id || draft.status === "Approved after launch") && <option>Approved after launch</option>}
              <option>Resolved</option>
              {(original?.status === "Resolved" || original?.status === "Closed") && <option>Closed</option>}
            </select></label>
          </div>
          <label className={s.field}>Cause and current progress<textarea {...field("cause")}/></label>
          <label className={s.field}>Actions taken<textarea {...field("actions")}/></label>
          <label className={s.field}>Proposed solution and next steps<textarea {...field("next")}/></label>
          <div className={s.pair}>
            <label className={s.field}>Responsible person<select required value={draft.ownerId} onChange={e => setDraft({ ...draft, ownerId: e.target.value })}>
              {!draft.ownerId && <option value="" disabled>Choose a person</option>}
              {ownerOptions(people)}
            </select></label>
            <label className={s.field}>Estimated resolution<input type="date" required value={draft.estimated} onChange={e => setDraft({ ...draft, estimated: e.target.value })}/></label>
          </div>
          <label className={s.field}>Other department assistance needed?<select value={draft.assistance} onChange={e => setDraft({ ...draft, assistance: e.target.value as Issue["assistance"] })}>
            <option>No</option><option>Yes</option>
          </select></label>
          <label><input type="checkbox" checked={draft.significant} onChange={e => setDraft({ ...draft, significant: e.target.checked })}/> Significant issue requiring Arfey’s intervention</label>
          {!archived && <button type="submit" className={s.primary}>Save report</button>}
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>}
  </section>;
}
