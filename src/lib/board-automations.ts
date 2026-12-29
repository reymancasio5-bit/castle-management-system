import { CastleError, type Employee, type StandaloneAutomation, type StandaloneBoard, type StandaloneRow, type Workspace } from "./domain";
import { hasPage } from "./page-access";
import { validStandaloneCell } from "./board-cells";

export function normalized(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function limit(text: string, max: number) {
  return text.trimStart().slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

export function renderAutomationText(template: string, board: StandaloneBoard, row: StandaloneRow, value: string, max = 180) {
  const fields = new Map([["item", row.cells.name], ["board", board.name], ["value", value]]);
  const text = template.replace(/\{(item|board|value)\}/g, (_, key: string) => limit(fields.get(key) ?? "", max));
  return limit(text, max) || limit(row.cells.name, max);
}

function unique<T>(items: T[]) {
  return items.length === 1 ? items[0] : undefined;
}

function trackerRecipient(workspace: Workspace, firstName: string) {
  const matches = (person: { name: string }) => normalized(person.name).split(" ")[0] === firstName;
  const members = workspace.employees.filter(p => hasPage(p, "work") && matches(p));
  if (members.length) return unique(members)?.id ?? "";
  const invite = unique(workspace.invitations.filter(i => i.status === "Pending" && matches(i)));
  return invite ? "invite:" + invite.id : "";
}

export function pendingAssigneeName(recipientId: string, workspace: Workspace) {
  if (!recipientId.startsWith("invite:")) return;
  return workspace.pendingTaskAssignees?.find(p => p.id === recipientId)?.name ??
    workspace.invitations.find(i => i.status === "Pending" && "invite:" + i.id === recipientId)?.name;
}

function statusColumn(board: StandaloneBoard) {
  return unique(board.columns.filter(c => normalized(c.name) === "listing status"));
}

// Resolve names only when installing the two presets. From then on stable IDs
// survive renames, and even an explicitly saved empty list is authoritative.
export function boardAutomations(board: StandaloneBoard, state: Workspace): StandaloneAutomation[] | undefined {
  if (board.automations !== undefined || normalized(board.name) !== "new listings creation tracker") {
    return board.automations;
  }
  const column = statusColumn(board);
  const pending = column?.options?.find(v => normalized(v) === "pending verification") ?? "Pending Verification";
  const group = unique(state.boards.tasks.groups.filter(g => normalized(g.name) === "to do"));
  const task = {
    kind: "task", priority: "Medium", dueDays: 0, effort: 1, ...(group && { groupId: group.id }),
  } as const;
  return [
    {
      id: "listing-creation", name: "Listing creation", enabled: true, trigger: { kind: "created" },
      action: { ...task, recipientId: trackerRecipient(state, "ahl"), title: "Create listing — {item}" },
    },
    {
      id: "listing-verification", name: "Listing verification", enabled: true,
      trigger: { kind: "changed", columnId: column?.id ?? "", value: pending },
      action: { ...task, recipientId: trackerRecipient(state, "reyman"), title: "Verify listing — {item}" },
    },
  ];
}

export function installBoardAutomations(state: Workspace, author?: Employee) {
  for (const board of state.boards.standalone ?? []) {
    if (board.automations === undefined) {
      const rules = boardAutomations(board, state);
      if (rules) board.automations = author && !hasPage(author, "work") ? [] : rules;
    }
  }
}

// Removing a manual Tasks group should leave new work ungrouped just like
// existing tasks, without stopping the source board's other actions.
export function reconcileTaskGroups(state: Workspace) {
  const groups = new Set(state.boards.tasks.groups.map(group => group.id));
  for (const board of state.boards.standalone ?? []) {
    let changed = false;
    for (const { action } of board.automations ?? []) {
      if (action.kind === "task" && action.groupId && !groups.has(action.groupId)) {
        delete action.groupId;
        changed = true;
      }
    }
    if (changed) board.revision = (board.revision ?? 0) + 1;
  }
}

// When building a tracker from scratch the column may be added after the board.
export function refreshAutomationColumns(board: StandaloneBoard, id: string, labelMap?: Record<string, string>) {
  for (const { id: ruleId, trigger, condition } of board.automations ?? []) {
    if (ruleId === "listing-verification" && trigger.kind === "changed" && !trigger.columnId) {
      trigger.columnId = statusColumn(board)?.id ?? "";
    }
    if (!labelMap) continue;
    for (const field of [trigger.kind === "changed" ? trigger : undefined, condition]) {
      if (field?.columnId === id && field.value && Object.hasOwn(labelMap, field.value)) {
        field.value = labelMap[field.value];
      }
    }
  }
}

function fieldIssue(board: StandaloneBoard, field: {columnId: string; value?: string}) {
  const column = board.columns.find(c => c.id === field.columnId);
  if (!column) return "Choose an existing column.";
  if (field.value !== undefined && (!field.value.trim() ||
    (column.type !== "tags" && !validStandaloneCell(column, field.value)))) {
    return "Choose a valid value for “" + column.name + "”.";
  }
}

export function automationIssue(rule: StandaloneAutomation, board: StandaloneBoard, state: Workspace): string | undefined {
  const { trigger, condition, action } = rule;
  const issue = (trigger.kind === "changed" && fieldIssue(board, trigger)) || (condition && fieldIssue(board, condition));
  if (issue) return issue;
  if (action.kind === "move") {
    if (!board.groups.some(g => g.id === action.groupId)) return "Choose an existing board group.";
    return;
  }
  const task = action.kind === "task";
  if (task && action.groupId && !state.boards.tasks.groups.some(g => g.id === action.groupId)) {
    return "Choose an existing task group.";
  }
  if (task && pendingAssigneeName(action.recipientId, state)) return;
  const person = state.employees.find(p => p.id === action.recipientId);
  const allowed = task ? state.taskAssigneeIds : state.boardMentionIds;
  if (!person || !hasPage(person, task ? "work" : "board") || (allowed && !allowed.includes(person.id))) {
    return task ? "Choose an active assignee with Tasks access." : "Choose an active recipient with Board access.";
  }
}

export function setAutomations(
  state: Workspace, board: StandaloneBoard, actor: Employee, rules: StandaloneAutomation[], revision?: number,
) {
  if (!hasPage(actor, "work")) {
    throw new CastleError("Board and Tasks access are required to manage automations.", "FORBIDDEN", 403);
  }
  if (revision === undefined) throw new CastleError("Reopen Automate to load the latest rules.", "STALE_BOARD", 409);
  const retained = new Set<string>();
  for (const rule of rules) {
    const current = board.automations?.find(r => r.id === rule.id);
    const action = rule.action;
    if (action.kind === "task" && current?.action.kind === "task" && current.action.recipientId === action.recipientId) {
      retained.add(rule.id);
    }
    // An invited account is supported only for an already bound preset.
    if (action.kind === "task" && action.recipientId.startsWith("invite:") && !retained.has(rule.id)) {
      throw new CastleError("Choose an active assignee.", "INVALID_AUTOMATION");
    }
    const issue = rule.enabled && automationIssue(rule, board, state);
    if (issue) throw new CastleError(rule.name + " — " + issue, "INVALID_AUTOMATION");
  }
  if (board.queuedTasks) board.queuedTasks = board.queuedTasks.filter(q => retained.has(q.ruleId));
  board.automations = rules;
}
