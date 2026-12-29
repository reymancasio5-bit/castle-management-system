import { deletedMemberId, type AccessEvent, type Activity, type Employee, type Workspace } from "./domain";
import { packList, readList } from "./workspace-lists";

// Keep the event timeline without keeping a second directory of deleted accounts.
export function redactMemberAccess(event: AccessEvent, person: Employee) {
  if (event.actorId === person.id) {
    delete event.actorId;
    event.actor = "Deleted user";
  }
  const email = person.email.toLowerCase();
  if (event.targetId === person.id || event.email?.toLowerCase() === email) {
    delete event.targetId;
    delete event.email;
    event.target = "Deleted user";
  }
  if (event.action === "Work reassigned" && event.detail.toLowerCase().endsWith(" (" + email + ")")) {
    event.detail = event.detail.split(" → ")[0] + " → Deleted user";
  }
}

// Called on the private workspace copy after removal, the handoff and authorization.
// Shared work outlives its author. Never credit it to the person deleting the account.
export function deleteMember(state: Workspace, person: Employee, admin: Employee) {
  const keep = (id: string) => id !== person.id;
  state.employees = state.employees.filter(p => keep(p.id));
  state.notifications = state.notifications.filter(n => keep(n.recipientId));
  state.invitations = state.invitations.filter(i => i.email !== person.email.toLowerCase());
  state.accessHistory?.forEach(event => redactMemberAccess(event, person));
  if (state.boardMentionIds) state.boardMentionIds = state.boardMentionIds.filter(keep);
  if (state.taskAssigneeIds) state.taskAssigneeIds = state.taskAssigneeIds.filter(keep);
  if (state.boardParticipants) state.boardParticipants = state.boardParticipants.filter(p => keep(p.id));

  function activity(entry: Activity) {
    if (entry.actorId === person.id) entry.actorId = deletedMemberId;
  }
  function post(item: { authorId?: string; authorName?: string; likedBy?: string[]; seenBy?: string[] }) {
    if (item.authorId === person.id) {
      item.authorId = deletedMemberId;
      delete item.authorName;
    }
    if (item.likedBy) item.likedBy = item.likedBy.filter(keep);
    if (item.seenBy) item.seenBy = item.seenBy.filter(keep);
  }
  state.activity.forEach(activity);
  for (const project of state.projects) {
    project.memberIds = project.memberIds.filter(keep);
    if (project.ownerId === person.id) project.ownerId = deletedMemberId;
  }
  for (const task of state.tasks) {
    if (task.assigneeId === person.id) task.assigneeId = deletedMemberId;
    if (task.standaloneOwnerId === person.id) task.standaloneOwnerId = deletedMemberId;
    task.activity.forEach(activity);
    task.comments.forEach(post);
    task.submissions.forEach(post);
  }
  for (const thread of state.threads) {
    post(thread);
    thread.comments.forEach(post);
  }
  for (const mistake of state.mistakes) {
    if (mistake.memberId === person.id) mistake.memberId = deletedMemberId;
  }
  for (const board of state.boards.standalone ?? []) {
    if (board.ownerId === person.id) board.ownerId = admin.id;
    for (const job of board.queuedTasks ?? []) if (job.actorId === person.id) job.actorId = deletedMemberId;
    for (const rule of board.automations ?? []) {
      if (rule.action.kind !== "move" && !keep(rule.action.recipientId)) {
        rule.action.recipientId = deletedMemberId;
        rule.enabled = false;
        board.revision = (board.revision ?? 0) + 1;
      }
    }
    for (const row of board.rows) {
      row.activity?.forEach(activity);
      row.updates?.forEach(post);
    }
  }
  for (const board of [state.boards.tasks, state.boards.projects]) {
    board.rules = board.rules.filter(rule => rule.field !== "person" || keep(rule.value));
    // Include inactive column types so switching back cannot revive a deleted assignment.
    const columns = [...board.columns, ...Object.values(board.variants ?? {}).flat()];
    const people = columns.filter(c => !c.builtin && (c.type === "people" || c.type === "vote"));
    for (const row of Object.values(board.cells)) {
      for (const { id } of people) {
        if (!row[id]) continue;
        const ids = readList(row[id]);
        if (!ids.includes(person.id)) continue;
        const remaining = ids.filter(keep);
        if (remaining.length) row[id] = packList(remaining);
        else delete row[id];
      }
    }
  }
}
