import type { BoardColumn, Command, Notification, StandaloneAutomation, StandaloneBoard, StandaloneRow, Workspace } from "./domain";
import { automationIssue, limit, normalized, pendingAssigneeName, renderAutomationText } from "./board-automations";
import { recordBoardActivity } from "./board-updates";
import { createTasks, type NewTask } from "./create-tasks";
import { isActiveMember } from "./teams";
import { readList } from "./workspace-lists";

type TaskAction = Extract<StandaloneAutomation["action"], { kind: "task" }>;
type Edit = Extract<Command, { type: "changeBoard" | "addBoardItem" | "editBoardItem" }>;
const workspaceDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit",
});

function assignment(
  board: StandaloneBoard, row: StandaloneRow, action: TaskAction, actorId: string, now: string, today: string, value: string,
): NewTask {
  const due = new Date(today + "T12:00:00Z");
  due.setUTCDate(due.getUTCDate() + action.dueDays);
  const title = renderAutomationText(action.title, board, row, value);
  recordBoardActivity(row, actorId, now, "Automation created the task “" + title + "”.");
  return {
    actorId, boardSource: { boardId: board.id, rowId: row.id },
    command: {
      type: "createTask", groupId: action.groupId,
      input: {
        title, assigneeId: action.recipientId, priority: action.priority, effort: action.effort,
        description: limit(board.name + " · " + row.cells.name, 8000),
        dueDate: due.toISOString().slice(0, 10), projectId: null, status: "To Do",
      },
    },
  };
}

function matches(column: BoardColumn, cell: string, target: string) {
  if (column.type === "label") return cell === target;
  if (column.type === "tags") return readList(cell).some(tag => normalized(tag) === normalized(target));
  if (column.type === "link") return readList(cell)[0] === target;
  return normalized(cell) === normalized(target);
}

function changedRows(before: StandaloneBoard, board: StandaloneBoard, command: Edit) {
  // Adds and duplicates append fresh IDs. All other item changes preserve IDs.
  if (board.rows.length > before.rows.length) return board.rows.slice(before.rows.length);
  const action = command.type === "changeBoard" ? command.action : undefined;
  if (action?.kind === "setCells") {
    const ids = new Set(action.rowIds);
    return board.rows.filter(row => ids.has(row.id));
  }
  const rowId = command.type === "editBoardItem" ? command.rowId : action?.kind === "saveItem" && action.rowId;
  return rowId ? board.rows.filter(row => row.id === rowId) : [];
}

export function runBoardAutomations(previous: Workspace, state: Workspace, command: Edit, actorId: string, now: string) {
  if (command.type === "changeBoard" &&
    !["saveItem", "setCells", "duplicateItems", "duplicateGroup"].includes(command.action.kind)) return;
  const board = state.boards.standalone?.find(b => b.id === command.boardId);
  if (!board?.automations?.some(rule => rule.enabled)) return;
  const before = previous.boards.standalone?.find(b => b.id === board.id);
  if (!before) return;
  const columns = new Map(board.columns.map(c => [c.id, c]));
  const oldRows = new Map(before.rows.map(row => [row.id, row]));
  const rules = board.automations.filter(rule => rule.enabled).map(rule => ({
    rule, issue: automationIssue(rule, board, state),
    invited: rule.action.kind === "task" && pendingAssigneeName(rule.action.recipientId, state),
  }));
  const tasks: NewTask[] = [];
  const notices: Notification[] = [];
  const moves = new Map<string, string>();
  const today = workspaceDay.format(new Date(now));
  for (const row of changedRows(before, board, command)) {
    if (row.archived || row.parentId) continue;
    const old = oldRows.get(row.id);
    for (const { rule, issue, invited } of rules) {
      const { trigger, condition, action } = rule;
      let value = "";
      if (trigger.kind === "created") {
        if (old) continue;
      } else {
        if (!old) continue;
        const column = columns.get(trigger.columnId);
        if (!column) continue;
        const prior = old.cells[column.id] ?? "";
        value = row.cells[column.id] ?? "";
        if (value === prior || (trigger.value !== undefined &&
          (!matches(column, value, trigger.value) || matches(column, prior, trigger.value)))) continue;
        if (column.type === "tags") value = readList(value).join(", ");
        if (column.type === "link") value = readList(value)[0] ?? "";
      }
      if (condition) {
        const column = columns.get(condition.columnId);
        if (!column || !matches(column, row.cells[column.id] ?? "", condition.value)) continue;
      }
      if (issue) {
        recordBoardActivity(row, actorId, now, "Skipped “" + rule.name + "”. " + issue);
      } else if (action.kind === "move") {
        moves.set(row.id, action.groupId);
      } else if (action.kind === "notify") {
        notices.push({
          id: crypto.randomUUID(), kind: "Reminder", title: rule.name, read: false, createdAt: now,
          recipientId: action.recipientId, boardId: board.id, rowId: row.id,
          body: renderAutomationText(action.message, board, row, value, 8000),
        });
        recordBoardActivity(row, actorId, now, "Automation sent a notification for “" + rule.name + "”.");
      } else if (invited) {
        (board.queuedTasks ??= []).push({ rowId: row.id, ruleId: rule.id, actorId, value: limit(value, 180) });
        recordBoardActivity(row, actorId, now, "Task queued until " + invited + " joins the workspace.");
      } else {
        tasks.push(assignment(board, row, action, actorId, now, today, value));
      }
    }
  }
  if (moves.size) {
    for (const row of board.rows) {
      const target = moves.get(row.parentId ?? row.id);
      if (target && target !== row.groupId) {
        row.groupId = target;
        recordBoardActivity(row, actorId, now, "Automation moved this item to another group.");
      }
    }
  }
  if (notices.length) state.notifications = notices.reverse().concat(state.notifications);
  createTasks(state, tasks, now);
}

// Accepting an invitation installs the real employee ID and drains only events
// recorded for that exact invitation. Never scan historical rows for new work.
export function settleAutomationInvite(state: Workspace, invitationId: string, actorId: string, now: string, memberId?: string) {
  const tasks: NewTask[] = [];
  const today = workspaceDay.format(new Date(now));
  const active = new Set(state.employees.filter(isActiveMember).map(person => person.id));
  for (const board of state.boards.standalone ?? []) {
    const actions = new Map<string, TaskAction>();
    for (const { id, action } of board.automations ?? []) {
      if (action.kind === "task" && action.recipientId === "invite:" + invitationId) {
        action.recipientId = memberId ?? "";
        actions.set(id, action);
      }
    }
    if (!actions.size) continue;
    const rows = new Map(board.rows.map(r => [r.id, r]));
    board.queuedTasks = board.queuedTasks?.filter(job => {
      const action = actions.get(job.ruleId);
      if (!action) return true;
      const row = rows.get(job.rowId);
      if (row && !row.archived && memberId) {
        const owner = active.has(job.actorId) ? job.actorId : actorId;
        const groupId = state.boards.tasks.groups.find(g => g.id === action.groupId)?.id;
        tasks.push(assignment(board, row, { ...action, groupId }, owner, now, today, job.value ?? ""));
      } else if (row) {
        recordBoardActivity(row, actorId, now, "Cancelled the queued task because the invitation was revoked or the item was archived.");
      }
      return false;
    });
    if (!board.queuedTasks?.length) delete board.queuedTasks;
    board.revision = (board.revision ?? 0) + 1;
  }
  createTasks(state, tasks, now);
}
