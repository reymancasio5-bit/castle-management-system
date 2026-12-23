import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type Command, type Workspace } from "../src/lib/domain";
import { checkListingCount } from "../src/lib/member-access";
import { createSeed } from "../src/lib/seed";
import { isActiveMember } from "../src/lib/teams";
import { acceptVerifiedInvitation, applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";
import { packList } from "../src/lib/workspace-lists";

const target = { employeeId: "e3", revision: 0 };
const promote = { type: "setMemberRole", ...target, role: "Manager" } as const;
const deactivate = { type: "deactivateMember", ...target } as const;
const remove = { type: "removeMember", ...target } as const;
const expected = { tasks: 1, projects: 0, listings: 0 };
const transfer = { type: "reassignWork", ...target, toId: "e6", expected } as const;
const stale = { status: 409, code: "STALE_ACCESS" };
const person = (state: Workspace, id = "e3") => state.employees.find(p => p.id === id)!;

test("restore takes over archived work left by a removed user and preserves completed work", () => {
  const state = createSeed();
  state.projects[0].archived = true;
  state.projects[0].ownerId = "e3";
  state.tasks[1].status = "Done";
  state.tasks[1].assigneeId = "e3";
  const closed = apply(state, "e1", remove);
  const restored = apply(closed, "e1", { type: "archiveRows", board: "projects", ids: ["p1"], archived: false });
  assert.equal(restored.projects[0].ownerId, "e1");
  assert.equal(restored.tasks[0].assigneeId, "e1");
  assert.equal(restored.tasks[1].assigneeId, "e3");
});

test("only administrators can manage access and protected accounts cannot be changed", () => {
  const state = createSeed();
  const commands = [promote, deactivate, remove, transfer, { type: "reactivateMember", ...target }] as const;
  for (const command of commands) {
    for (const actor of ["e2", "e3", "e4"]) assert.throws(() => apply(state, actor, command), { status: 403 });
    assert.throws(() => apply(state, "e1", { ...command, employeeId: "e1" }), { status: 403 });
    assert.throws(() => apply(state, "e1", { ...command, employeeId: "missing" }), { status: 404 });
    assert(!commandSchema.safeParse({ ...command, demoActorId: "e1" }).success);
  }
  for (const invalid of [{ ...promote, role: "Administrator" }, { ...deactivate, revision: -1 },
    { ...transfer, expected: { ...expected, listings: -1 } }, { ...remove, accessStatus: "removed" }]) {
    assert(!commandSchema.safeParse(invalid).success);
  }
  assert.equal(state.accessHistory, undefined);
});

test("roles take effect immediately, preserve custom job titles and reject stale edits", () => {
  const before = createSeed();
  const changed = apply(before, "e1", promote);
  assert.equal(person(changed).role, "Manager");
  assert.equal(person(changed).title, person(before).title);
  assert.equal(person(changed).accessRevision, 1);
  assert(!scopedWorkspace(before, "e3").tasks.some(t => t.id === "t2"));
  assert(scopedWorkspace(changed, "e3").tasks.some(t => t.id === "t2"));
  assert.equal(changed.accessHistory?.[0].action, "Role changed");
  assert.equal(changed.accessHistory?.[0].actorId, "e1");
  assert.equal(changed.accessHistory?.[0].targetId, "e3");
  assert.throws(() => apply(changed, "e1", deactivate), stale);
  assert.throws(() => apply(changed, "e1", { type: "setMemberTeam", ...target, team: "New" }), stale);
  assert.deepEqual(apply(changed, "e1", { ...promote, revision: 1 }), changed);
  person(changed).title = "Manager";
  const restored = apply(changed, "e1", { ...promote, revision: 1, role: "Employee" });
  assert.equal(person(restored).title, "Employee");
  assert.equal(person(restored).accessRevision, 2);
  assert(!scopedWorkspace(restored, "e3").tasks.some(t => t.id === "t2"));
});

test("deactivation immediately denies access while retaining work and supports reactivation", () => {
  const state = createSeed();
  const paused = apply(state, "e1", deactivate);
  assert(!isActiveMember(person(paused)));
  assert.deepEqual(paused.tasks, state.tasks);
  assert.deepEqual(paused.projects, state.projects);
  assert.throws(() => scopedWorkspace(paused, "e3"), { status: 401 });
  assert.throws(() => apply(paused, "e3", { type: "readAll" }), { status: 401 });
  assert.throws(() => apply(paused, "e1", { ...promote, revision: 1 }), stale);
  const reactivate = { type: "reactivateMember", employeeId: "e3", revision: 1 } as const;
  const active = apply(paused, "e1", reactivate);
  assert(isActiveMember(person(active)));
  assert.equal(person(active).accessRevision, 2);
  assert(scopedWorkspace(active, "e3").tasks.some(task => task.id === "t1"));
  assert.throws(() => apply(active, "e1", { ...reactivate, revision: 2 }), stale);
  assert.deepEqual(active.accessHistory?.map(e => e.action), ["Reactivated", "Deactivated"]);
  for (const id of ["e2", "e3"]) assert.equal(scopedWorkspace(active, id).accessHistory, undefined);
});

test("transfers compare the preview with current work and permanently removed members stay inactive", () => {
  const state = createSeed();
  assert.throws(() => apply(state, "e1", remove), { code: "TRANSFER_REQUIRED", status: 409 });
  assert.throws(() => apply(state, "e1", { ...transfer, expected: { ...expected, tasks: 2 } }), stale);
  assert.throws(() => apply(state, "e1", { ...transfer, expected: { ...expected, projects: 1 } }), stale);
  for (const toId of ["e3", "missing"]) assert.throws(() => apply(state, "e1", { ...transfer, toId }), stale);
  const inactive = apply(state, "e1", { ...deactivate, employeeId: "e6" });
  assert.throws(() => apply(inactive, "e1", transfer), stale);
  assert.throws(() => checkListingCount(transfer, 1), stale);
  assert.throws(() => checkListingCount(remove, 1), { code: "TRANSFER_REQUIRED" });
  assert.doesNotThrow(() => checkListingCount(deactivate, 1));
  const moved = apply(state, "e1", transfer);
  assert(isActiveMember(person(moved)));
  assert.equal(moved.tasks[0].assigneeId, "e6");
  assert.equal(moved.accessHistory?.[0].action, "Work reassigned");
  assert.throws(() => apply(moved, "e1", transfer), stale);
  const pausedAndTransferred = apply(state, "e1", { ...deactivate, toId: "e6", expected });
  assert.equal(person(pausedAndTransferred).accessStatus, "deactivated");
  assert.equal(pausedAndTransferred.tasks[0].assigneeId, "e6");
  assert.deepEqual(pausedAndTransferred.accessHistory?.map(e => e.action), ["Deactivated", "Work reassigned"]);
  const paused = apply(state, "e1", deactivate);
  const removed = apply(paused, "e1", { ...remove, toId: "e6", revision: 1, expected });
  assert.equal(person(removed).accessStatus, "removed");
  assert.equal(person(removed).accessRevision, 2);
  assert.equal(removed.tasks[0].assigneeId, "e6");
  assert.deepEqual(removed.accessHistory?.map(e => e.action), ["Removed", "Work reassigned", "Deactivated"]);
  assert.throws(() => apply(removed, "e1", { type: "reactivateMember", employeeId: "e3", revision: 2 }), stale);
  assert.throws(() => scopedWorkspace(removed, "e3"), { status: 401 });
  assert(workspaceSchema.safeParse(removed).success);
});

test("new assignments to inactive people are rejected without erasing historical references", () => {
  const seed = createSeed();
  const board = seed.boards.tasks;
  board.columns.push({ id: "watchers", type: "people", name: "Watchers", width: 160 });
  board.cells.t1 = { watchers: packList(["e3"]) };
  board.rules.push({ id: "r1", field: "person", when: "In Progress", value: "e3" });
  const state = apply(seed, "e1", deactivate);
  const commands: Command[] = [
    { type: "updateTask", taskId: "t2", input: { assigneeId: "e3" } },
    { type: "duplicateRows", board: "tasks", ids: ["t1"] },
    { type: "updateProject", projectId: "p1", input: { ownerId: "e3" } },
    { type: "updateProject", projectId: "p2", input: { memberIds: ["e1", "e3", "e6", "e7"] } },
    { type: "createMistake", input: { projectId: "p1", memberId: "e3", dateFound: "2030-03-01", detail: "Wrong date",
      severity: "Medium", status: "Open", repeat: false } },
    { type: "setBoardCell", board: "tasks", rowId: "t2", columnId: "watchers", value: packList(["e4", "e3"]) },
  ];
  for (const command of commands) assert.throws(() => apply(state, "e1", command), { code: "INVALID_ASSIGNEE" }, command.type);
  const updated = apply(state, "e1", { type: "updateTask", taskId: "t1", input: { title: "Updated title" } });
  assert.equal(updated.tasks[0].assigneeId, "e3");
  assert.equal(updated.boards.tasks.cells.t1.watchers, packList(["e3"]));
  const progressed = apply(state, "e1", { type: "updateTask", taskId: "t2", input: { status: "In Progress" } });
  assert.equal(progressed.tasks[1].assigneeId, "e4");
});

test("review requests skip deactivated managers even when they own the project", () => {
  const state = apply(createSeed(), "e1", { ...deactivate, employeeId: "e2" });
  const submitted = apply(state, "e3", { type: "submitTask", taskId: "t1", note: "Ready" });
  assert.equal(submitted.notifications[0].recipientId, "e1");
  assert.equal(submitted.notifications[0].kind, "Review request");
});

test("invitation events retain actor and recipient details in newest-first order", () => {
  const input = { name: "Jo", email: "jo@example.org", role: "Employee" } as const;
  const invited = apply(createSeed(), "e1", { type: "inviteUser", input });
  const revoked = apply(invited, "e1", { type: "revokeInvitation", invitationId: invited.invitations[0].id });
  const again = apply(revoked, "e1", { type: "inviteUser", input });
  const joined = acceptVerifiedInvitation(again, again.invitations[0].id);
  assert.deepEqual(joined.accessHistory?.map(e => e.action), ["Accepted", "Invited", "Revoked", "Invited"]);
  assert(joined.accessHistory?.every(e => e.email === input.email && e.target === input.name));
  assert.equal(joined.accessHistory?.[0].actorId, joined.viewerId);
  assert.equal(scopedWorkspace(joined, joined.viewerId).accessHistory, undefined);
});
