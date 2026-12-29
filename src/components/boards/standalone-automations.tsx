import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Bell, CheckSquare, CircleAlert, MoveRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { automationIssue, pendingAssigneeName } from "@/lib/board-automations";
import { priorities, type BoardColumn, type StandaloneAutomation as Rule, type StandaloneBoard } from "@/lib/domain";
import { hasPage } from "@/lib/page-access";
import { useCastle } from "../castle-context";
import { Modal } from "./ui";
import styles from "./standalone-automations.module.css";

type Action = Rule["action"];
type Match = { columnId: string; value?: string };

function newAction(kind: Action["kind"], userId: string, board: StandaloneBoard): Action {
  if (kind === "notify") return { kind, recipientId: userId, message: "{item} on {board}" };
  if (kind === "move") return { kind, groupId: board.groups[0]?.id ?? "" };
  return { kind, recipientId: userId, title: "{item}", priority: "Medium", dueDays: 0, effort: 1 };
}

function Summary({ board, rule }: { board: StandaloneBoard; rule: Rule }) {
  const { workspace } = useCastle();
  const { trigger, condition, action } = rule;
  function match({ columnId, value }: Match, change: boolean) {
    const column = board.columns.find(c => c.id === columnId);
    const label = column?.type === "checkbox" && value ? (value === "true" ? "Checked" : "Unchecked") : value;
    return (column?.name ?? "Missing column") + (change ? " changes" : " is") +
      (label ? (change ? " to " : " ") + "“" + label + "”" : "");
  }
  const recipient = action.kind !== "move" && workspace.employees.find(p => p.id === action.recipientId)?.name;
  const invited = action.kind === "task" && pendingAssigneeName(action.recipientId, workspace);
  return <div className={styles.summary}>
    <strong>{rule.name}</strong>
    <p>{trigger.kind === "created" ? "When an item is added" : "When " + match(trigger, true)}
      {condition && " and " + match(condition, false)}</p>
    <p><ArrowRight size={14}/>{action.kind === "task" ? "Create a task for " + (recipient || invited || "missing assignee")
      : action.kind === "notify" ? "Notify " + (recipient || "missing recipient")
      : "Move to " + (board.groups.find(g => g.id === action.groupId)?.name ?? "missing group")}</p>
    {invited && <small>Tasks will wait for {invited} to accept the invitation.</small>}
  </div>;
}

function MatchFields({ columns, match, change, update }: {
  columns: BoardColumn[]; match: Match; change?: boolean; update: (columnId: string, value: string) => void;
}) {
  const column = columns.find(c => c.id === match.columnId);
  const options = column?.type === "checkbox" ? ["true", "false"] : column?.type === "label" ? column.options ?? [] : undefined;
  const value = match.value ?? "";
  const placeholder = column?.type === "tags" ? "Single tag" : column?.type === "link" ? "Link URL" : "Value";
  return <>
    <label>{change ? "Column" : "Condition column"}
      <select required value={column?.id ?? ""} onChange={e => update(e.target.value, "")}>
        {!column && <option value="" disabled>Choose a column</option>}
        {columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </label>
    <label>{change ? "Changes to" : "Equals"}
      {options ? <select required={!change} value={value} onChange={e => update(match.columnId, e.target.value)}>
        <option value="" disabled={!change}>{change ? "Any value" : "Choose a value"}</option>
        {value && !options.includes(value) && <option value={value} disabled>{value} (unavailable)</option>}
        {options.map(v => <option key={v} value={v}>{column?.type === "checkbox" ? v === "true" ? "Checked" : "Unchecked" : v}</option>)}
      </select> : <input required={!change} maxLength={1000} value={value}
        placeholder={change ? placeholder + " or leave blank for any" : placeholder}
        onChange={e => update(match.columnId, e.target.value)}/>}
    </label>
  </>;
}

function Editor({ board, rule, setRule }: { board: StandaloneBoard; rule: Rule; setRule: (rule: Rule) => void }) {
  const { workspace, employee } = useCastle();
  const { trigger, condition, action } = rule;
  const update = (patch: Partial<Rule>) => setRule({ ...rule, ...patch });
  const setAction = (action: Action) => update({ action });
  const defaultColumn = board.columns.find(c => c.type === "label")?.id ?? board.columns[0].id;
  // Let users explore the choices without losing a configured recipient or template.
  const actions = useRef(new Map<string, Action>());
  const lastChange = useRef<Rule["trigger"]>({ kind: "changed", columnId: defaultColumn });
  function switchAction(kind: Action["kind"]) {
    actions.current.set(action.kind, action);
    setAction(actions.current.get(kind) ?? newAction(kind, employee.id, board));
  }
  function switchTrigger() {
    if (trigger.kind === "changed") lastChange.current = trigger;
    update({ trigger: trigger.kind === "created" ? lastChange.current : { kind: "created" } });
  }
  const task = action.kind === "task";
  const original = board.automations?.find(r => r.id === rule.id)?.action;
  const invited = task && original?.kind === "task" ? pendingAssigneeName(original.recipientId, workspace) : undefined;
  const ids = task ? workspace.taskAssigneeIds : workspace.boardMentionIds;
  const eligible = ids && new Set(ids);
  const people = workspace.employees.filter(p => eligible ? eligible.has(p.id) : hasPage(p, task ? "work" : "board"));
  const nameCounts = new Map<string, number>();
  for (const p of people) nameCounts.set(p.name, (nameCounts.get(p.name) ?? 0) + 1);
  const taskGroups = workspace.boards.tasks.groups;
  return <div className={styles.editor}>
    <label>Automation name<input autoFocus required maxLength={180} placeholder="Name this automation"
      value={rule.name} onChange={e => update({ name: e.target.value })}/></label>
    <section className={styles.grid}>
      <h3>When</h3>
      <label className={styles.full}>Trigger
        <select value={trigger.kind} onChange={switchTrigger}>
          <option value="created">An item is added</option>
          <option value="changed">A column changes</option>
        </select>
      </label>
      {trigger.kind === "changed" && <MatchFields columns={board.columns} match={trigger} change
        update={(columnId, value) => update({ trigger: { kind: "changed", columnId, value: value || undefined } })}/>}
      <button type="button" className={styles.link} onClick={() => update({
        condition: condition ? undefined : { columnId: defaultColumn, value: "" },
      })}>{condition ? <><X size={15}/>Remove condition</> : <><Plus size={15}/>Add condition</>}</button>
      {condition && <MatchFields columns={board.columns} match={condition}
        update={(columnId, value) => update({ condition: { columnId, value } })}/>}
    </section>
    <section className={styles.grid}>
      <h3>Then</h3>
      <label>Action<select value={action.kind} onChange={e => switchAction(e.target.value as Action["kind"])}>
        <option value="task">Create a task</option>
        <option value="notify">Send a notification</option>
        <option value="move" disabled={!board.groups.length}>Move to a group</option>
      </select></label>
      {action.kind === "move" ? <label>Destination group
        <select required value={action.groupId} onChange={e => setAction({ ...action, groupId: e.target.value })}>
          {!board.groups.some(g => g.id === action.groupId) && <option value={action.groupId} disabled>Choose a group</option>}
          {board.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </label> : <>
        <label>{task ? "Assignee" : "Recipient"}
          <select required value={action.recipientId} onChange={e => setAction({ ...action, recipientId: e.target.value })}>
            {invited && original?.kind === "task" && <option value={original.recipientId}>{invited} (invited)</option>}
            {!invited && !people.some(p => p.id === action.recipientId) && <option value={action.recipientId} disabled>Choose a member</option>}
            {people.map(p => <option key={p.id} value={p.id}>{p.name}{nameCounts.get(p.name) !== 1 && " · " + p.email}</option>)}
          </select>
        </label>
        {task ? <label className={styles.full}>Task title<input required maxLength={180} value={action.title}
          onChange={e => setAction({ ...action, title: e.target.value })}/></label>
          : <label className={styles.full}>Message<textarea rows={3} required maxLength={1000}
            value={action.message} onChange={e => setAction({ ...action, message: e.target.value })}/></label>}
        <small className={styles.full}>Use <code>{"{item}"}</code> for the item name, <code>{"{board}"}</code> for the board name
          {trigger.kind === "changed" && <> and <code>{"{value}"}</code> for the new value</>}.</small>
      </>}
      {task && <>
        <label>Priority<select value={action.priority} onChange={e => setAction({ ...action, priority: e.target.value as typeof action.priority })}>
          {priorities.map(p => <option key={p}>{p}</option>)}
        </select></label>
        <label>Task group<select value={action.groupId ?? ""} onChange={e => setAction({ ...action, groupId: e.target.value || undefined })}>
          <option value="">Ungrouped</option>
          {action.groupId && !taskGroups.some(g => g.id === action.groupId) && <option value={action.groupId} disabled>Missing group</option>}
          {taskGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select></label>
        <label>Due in days<input type="number" min={0} max={365} required defaultValue={action.dueDays}
          onChange={e => setAction({ ...action, dueDays: Number(e.target.value) })}/></label>
        <label>Hours<input type="number" min={0} max={1000} step="any" required defaultValue={action.effort}
          onChange={e => setAction({ ...action, effort: Number(e.target.value) })}/></label>
      </>}
    </section>
    <label className="bd-check"><input type="checkbox" checked={rule.enabled}
      onChange={e => update({ enabled: e.target.checked })}/>Enabled</label>
  </div>;
}

export function StandaloneAutomations({ board, onClose }: { board: StandaloneBoard; onClose: () => void }) {
  const { workspace, employee, mutate } = useCastle();
  const [initial] = useState(board);
  const [rules, setRules] = useState(initial.automations ?? []);
  const [draft, setDraft] = useState<Rule>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stale = (board.revision ?? 0) !== (initial.revision ?? 0);
  const queued = initial.queuedTasks?.length ?? 0;
  const staged = initial.automations ? rules !== initial.automations : rules.length > 0;
  const issue = (rule: Rule) => automationIssue(rule, initial, workspace);
  function edit(rule?: Rule) {
    setError("");
    setDraft(rule);
  }
  function change(next: Rule[]) {
    setRules(next);
    edit();
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || stale) return;
    const automations = !draft ? rules : rules.some(r => r.id === draft.id)
      ? rules.map(r => r.id === draft.id ? draft : r) : [...rules, draft];
    if (draft) {
      if (!draft.name.trim()) return setError("Enter an automation name.");
      if (draft.condition && !draft.condition.value.trim()) return setError("Enter a condition value.");
      if (draft.trigger.kind === "changed" && draft.trigger.value && !draft.trigger.value.trim()) {
        return setError("Enter a value or clear the field to match any change.");
      }
      if (draft.action.kind === "task" && !draft.action.title.trim()) return setError("Enter a task title.");
      if (draft.action.kind === "task" && !draft.action.effort) return setError("Enter more than zero hours.");
      if (draft.action.kind === "notify" && !draft.action.message.trim()) return setError("Enter a message.");
      const warning = issue(draft);
      if (draft.enabled && warning) return setError(warning);
      if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "done") return change(automations);
    }
    const invalid = automations.find(r => r.enabled && issue(r));
    if (invalid) return setError("Edit or pause “" + invalid.name + "” before saving.");
    setBusy(true);
    setError("");
    try {
      await mutate({ type: "changeBoard", boardId: initial.id, revision: initial.revision ?? 0,
        action: { kind: "setAutomations", automations } }, "Automations saved");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save automations.");
      setBusy(false);
    }
  }
  return <Modal title="Board Automations" className={styles.dialog} busy={busy} onClose={onClose}>
    <form onSubmit={save} className="bd-form">
      <div className={styles.scroll} key={draft?.id ?? ""}>
      <fieldset disabled={busy || stale} className={styles.body}>
        <p className={styles.context}><strong>{initial.name}</strong> · Rules run on top-level items only.</p>
        {queued > 0 && <p className={styles.queue}>{queued === 1 ? "1 task is" : queued + " tasks are"} waiting for invitation acceptance.
          Deleting a rule or changing its assignee cancels its waiting tasks.</p>}
        {draft ? <Editor rule={draft} setRule={edit} board={initial}/> : <>
          {rules.map(rule => {
            const warning = issue(rule);
            const ActionIcon = rule.action.kind === "task" ? CheckSquare : rule.action.kind === "notify" ? Bell : MoveRight;
            return <article key={rule.id} className={styles.rule} aria-label={rule.name}>
              <span className={styles.symbol}><ActionIcon size={18}/></span>
              <Summary rule={rule} board={initial}/>
              <div className={styles.controls}>
                <button type="button" role="switch" aria-label={"Enable " + rule.name} aria-checked={rule.enabled}
                  title={rule.enabled ? "Pause automation" : "Enable automation"}
                  onClick={() => change(rules.map(r => r.id === rule.id ? { ...r, enabled: !r.enabled } : r))}>
                  {rule.enabled ? "On" : "Off"}
                </button>
                <button type="button" title="Edit automation" aria-label={"Edit " + rule.name} onClick={() => edit(rule)}><Pencil size={15}/></button>
                <button type="button" title="Delete automation" aria-label={"Delete " + rule.name}
                  onClick={() => change(rules.filter(r => r.id !== rule.id))}><Trash2 size={15}/></button>
              </div>
              {warning && <p className={styles.warning}><CircleAlert size={15}/>{warning}</p>}
            </article>;
          })}
          {!rules.length && <p>Create tasks, send notifications or move items between groups when something changes on this board.</p>}
          <button type="button" className={styles.link} disabled={rules.length >= 30} onClick={() => edit({
            id: crypto.randomUUID(), name: "", enabled: true, trigger: { kind: "created" }, action: newAction("task", employee.id, initial),
          })}><Plus size={16}/>Add automation</button>
          {rules.length >= 30 && <small>This board has reached its limit of 30 automations.</small>}
        </>}
      </fieldset>
      </div>
      <div className={styles.bottom}>
        {!draft && staged && !busy && !stale && !error && <p role="status">Changes apply when you save automations.</p>}
        {!busy && (stale || error) && <p role="alert">{stale ? "This board changed. Reopen Automate to use the latest version." : error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={() => draft && !stale ? edit() : onClose()}>{draft && !stale ? "Cancel edit" : "Cancel"}</button>
          {draft && <button type="submit" disabled={busy || stale} value="done">Done</button>}
          <button type="submit" disabled={busy || stale} className="bd-primary">{busy ? "Saving…" : "Save Automations"}</button>
        </footer>
      </div>
    </form>
  </Modal>;
}
