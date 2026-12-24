import {
  CastleError, type AccessEvent, type Command, type Employee, type TransferCounts, type Workspace,
} from "./domain";
import { isActiveMember } from "./teams";
import { pageIds, pageLabels } from "./page-access";
import { transferSummary, transferWork } from "./member-transfer";
import { readList } from "./workspace-lists";
import { deleteMember } from "./delete-member";

// Compare the final records so duplicates, bulk edits and column conversions follow
// the same rules as a normal edit. Historical links can be left as they are.
export function checkNewAssignments(previous: Workspace, state: Workspace, inactive: Set<string>) {
  function check(id: string) {
    if (inactive.has(id)) throw new CastleError("Choose an active team member.", "INVALID_ASSIGNEE");
  }
  const tasks = new Map(previous.tasks.map(t => [t.id, t]));
  for (const task of state.tasks) {
    const old = tasks.get(task.id);
    if (task.assigneeId !== old?.assigneeId || task.projectId !== old?.projectId) check(task.assigneeId);
    if (task.standaloneOwnerId && task.standaloneOwnerId !== old?.standaloneOwnerId) check(task.standaloneOwnerId);
  }
  const projects = new Map(previous.projects.map(p => [p.id, p]));
  for (const project of state.projects) {
    const old = projects.get(project.id);
    if (old?.ownerId !== project.ownerId) check(project.ownerId);
    for (const id of project.memberIds) if (inactive.has(id) && !old?.memberIds.includes(id)) check(id);
  }
  const mistakes = new Map(previous.mistakes.map(m => [m.id, m.memberId]));
  for (const m of state.mistakes) if (mistakes.get(m.id) !== m.memberId) check(m.memberId);
  for (const key of ["tasks", "projects"] as const) {
    const before = previous.boards[key];
    const board = state.boards[key];
    const people = board.columns.filter(c => !c.builtin && c.type === "people");
    for (const column of people) {
      const existed = before.columns.some(c => c.id === column.id && c.type === "people");
      for (const [row, values] of Object.entries(board.cells)) {
        const value = values[column.id];
        const old = existed ? before.cells[row]?.[column.id] : "";
        if (!value || value === old) continue;
        for (const id of readList(value)) if (!readList(old ?? "").includes(id)) check(id);
      }
    }
  }
}

type MemberChange = Extract<Command, { employeeId: string }>;
type WithWork = Extract<Command, { type: "reassignWork" | "deactivateMember" | "removeMember" }>;

export function hasWorkAction(command: Command): command is WithWork {
  return command.type === "reassignWork" || command.type === "deactivateMember" || command.type === "removeMember";
}

export function recordAccess(state: Workspace, actor: Employee, target: Pick<Employee, "name" | "email"> & {id?: string},
  action: AccessEvent["action"], detail: string, createdAt = new Date().toISOString()) {
  const events = state.accessHistory ??= [];
  events.unshift({
    id: crypto.randomUUID(), createdAt, actor: actor.name, actorId: actor.id,
    target: target.name, targetId: target.id, email: target.email, action, detail,
  });
}

export function workDescription({ tasks, projects, listings }: TransferCounts) {
  return [tasks + (tasks === 1 ? " task" : " tasks"), projects + (projects === 1 ? " project" : " projects"),
    listings + (listings === 1 ? " listing" : " listings")].join(" · ");
}

function stale(): never {
  throw new CastleError("This member or their open work has changed. Reopen the action and review the latest details.", "STALE_ACCESS", 409);
}

export function checkListingCount(command: WithWork, count: number) {
  if (command.expected && command.expected.listings !== count) stale();
  if (count && command.type === "removeMember" && !command.toId) {
    throw new CastleError("Transfer open listings before removing this member.", "TRANSFER_REQUIRED", 409);
  }
}

export function updateMember(state: Workspace, actor: Employee, command: MemberChange, now: string) {
  if (actor.role !== "Administrator") throw new CastleError("Only administrators can manage access.", "FORBIDDEN", 403);
  const person = state.employees.find(p => p.id === command.employeeId);
  if (!person) throw new CastleError("This member could not be found.", "NOT_FOUND", 404);
  // Only a promotion stores a prior role. Founding and legacy administrators
  // have none and stay protected. The acting administrator always retains access.
  const reversal = command.type === "revokeAdministrator" && person.role === "Administrator" && person.roleBeforeAdmin;
  if (command.type !== "setMemberTeam" && (actor.id === person.id || (person.role === "Administrator" && !reversal))) {
    throw new CastleError("Administrator accounts are protected.", "FORBIDDEN", 403);
  }
  if (command.revision !== undefined && command.revision !== (person.accessRevision ?? 0)) stale();
  if (command.type === "deleteMember") {
    if (person.accessStatus !== "removed") stale();
    // Work that was complete at removal may have been reopened since then.
    const { tasks, projects } = transferSummary(state, person);
    if (tasks || projects) {
      throw new CastleError("Reassign this user’s reopened work before deleting their account.", "TRANSFER_REQUIRED", 409);
    }
    recordAccess(state, actor, person, "Deleted", "Account permanently deleted.", now);
    deleteMember(state, person, actor);
    return;
  }
  if (command.type === "reactivateMember") {
    if (isActiveMember(person)) stale();
  } else if (person.accessStatus === "removed" ||
    (!isActiveMember(person) && command.type !== "reassignWork" && command.type !== "removeMember")) stale();

  const log = (action: AccessEvent["action"], detail: string) => recordAccess(state, actor, person, action, detail, now);
  if (hasWorkAction(command)) {
    const { tasks, projects } = transferSummary(state, person);
    const expected = command.expected;
    if (expected && (expected.tasks !== tasks || expected.projects !== projects)) stale();
    if (command.toId) {
      const to = state.employees.find(p => p.id === command.toId && isActiveMember(p));
      if (!to || to.id === person.id || !expected || !(tasks || projects || expected.listings)) stale();
      transferWork(state, person, to, actor, now);
      log("Work reassigned", workDescription(expected) + " → " + to.name + " (" + to.email + ")");
    } else if (command.type === "removeMember" && (tasks || projects)) {
      throw new CastleError("Transfer open work before removing this member.", "TRANSFER_REQUIRED", 409);
    }
  }
  switch (command.type) {
    case "setPageAccess": {
      const changes = pageIds.filter(page => person.pageAccess?.[page] !== command.pageAccess[page]);
      if (!changes.length) return;
      log("Page access changed", changes.map(page => {
        const value = command.pageAccess[page];
        return pageLabels[page] + " → " + (value === undefined ? "Default" : value ? "Full access" : "Blocked");
      }).join(" · "));
      if (Object.keys(command.pageAccess).length) person.pageAccess = { ...command.pageAccess };
      else delete person.pageAccess;
      break;
    }
    case "setMemberTeam":
      if (command.team === person.team) return;
      log("Team changed", person.team + " → " + command.team);
      person.team = command.team;
      break;
    case "grantAdministrator":
    case "revokeAdministrator":
    case "setMemberRole": {
      const role = command.type === "grantAdministrator" ? "Administrator" :
        command.type === "revokeAdministrator" ? reversal : command.role;
      if (!role) stale();
      if (person.role === role) return;
      log("Role changed", person.role + " → " + role);
      if (person.role !== "Administrator" && role === "Administrator") person.roleBeforeAdmin = person.role;
      else delete person.roleBeforeAdmin;
      if (person.title === person.role) person.title = role;
      person.role = role;
      break;
    }
    case "deactivateMember":
      person.accessStatus = "deactivated";
      log("Deactivated", "Sign-in blocked and sessions ended");
      break;
    case "reactivateMember":
      log("Reactivated", (person.accessStatus === "removed" ? "Restored removed account · " : "") + person.role + " · " + person.team);
      person.accessStatus = "active";
      break;
    case "removeMember":
      person.accessStatus = "removed";
      log("Removed", "Sign-in blocked and sessions ended. Historical records retained.");
      break;
  }
  person.accessRevision = (person.accessRevision ?? 0) + 1;
}
