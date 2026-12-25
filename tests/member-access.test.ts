import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type Command, type Workspace } from "../src/lib/domain";
import { checkListingCount } from "../src/lib/member-access";
import { createSeed } from "../src/lib/seed";
import { fullPage, hasPage, pageIds } from "../src/lib/page-access";
import { isActiveMember } from "../src/lib/teams";
import { acceptVerifiedInvitation, applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";
import { packList } from "../src/lib/workspace-lists";

const target = { employeeId: "e3", revision: 0 };
const promote = { type: "setMemberRole", ...target, role: "Manager" } as const;
const deactivate = { type: "deactivateMember", ...target } as const;
const remove = { type: "removeMember", ...target } as const;
const erase = { type: "deleteMember", ...target, confirmed: true } as const;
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
  const commands = [promote, deactivate, remove, erase, transfer, { type: "reactivateMember", ...target }] as const;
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

test("only an administrator can explicitly grant a second active account full protected access", () => {
  const state = createSeed();
  const manager = person(state, "e2");
  manager.pageAccess = { board: false, messages: false, onboarding: false, reports: false, projects: false, sop: false };
  const grant = { type: "grantAdministrator", employeeId: manager.id, revision: 0, confirmed: true } as const;
  for (const invalid of [{ confirmed: false }, { confirmed: undefined }, { revision: undefined }, { demoActorId: "e1" }]) {
    assert(!commandSchema.safeParse({ ...grant, ...invalid }).success);
  }
  for (const actor of [manager.id, "e3"]) assert.throws(() => apply(state, actor, grant), { status: 403 });
  assert.throws(() => apply(state, "e1", { ...grant, employeeId: "e1" }), { status: 403 });
  assert.throws(() => apply(state, "e1", { ...grant, revision: 1 }), stale);
  const inactive = apply(state, "e1", { ...deactivate, employeeId: manager.id });
  assert.throws(() => apply(inactive, "e1", { ...grant, revision: 1 }), stale);
  const changed = workspaceSchema.parse(apply(state, "e1", grant));
  const admin = person(changed, manager.id);
  assert.deepEqual(admin, { ...manager, role: "Administrator", roleBeforeAdmin: manager.role, accessRevision: 1 });
  assert.deepEqual(person(changed, "e1"), person(state, "e1"));
  assert.equal(changed.employees.filter(p => p.role === "Administrator").length, 2);
  assert(pageIds.every(page => hasPage(admin, page) && fullPage(admin, page)));
  assert.equal(changed.accessHistory?.[0].detail, "Manager → Administrator");
  assert.equal(changed.accessHistory?.[0].actorId, "e1");
  assert.equal(changed.accessHistory?.[0].targetId, manager.id);
  const first = scopedWorkspace(changed, "e1");
  const second = scopedWorkspace(changed, manager.id);
  assert.deepEqual(first.projects, second.projects);
  assert.deepEqual(first.tasks, second.tasks);
  assert.deepEqual(first.invitations, second.invitations);
  assert(second.notifications.every(n => n.recipientId === manager.id));
  assert.equal(person(second, "e1").emailNotifications, undefined);
  const edited = apply(changed, manager.id, { type: "setPageAccess", ...target, pageAccess: { reports: true } });
  assert.equal(person(edited).pageAccess?.reports, true);
  for (const [actor, employeeId] of [["e1", manager.id], [manager.id, "e1"]]) {
    const revision = person(changed, employeeId).accessRevision ?? 0;
    for (const command of [promote, deactivate, remove]) {
      assert.throws(() => apply(changed, actor, { ...command, employeeId, revision }), { status: 403 });
    }
  }
  assert(!person(scopedWorkspace(changed, "e3"), manager.id).roleBeforeAdmin);
  const revoke = { ...grant, revision: 1, type: "revokeAdministrator" } as const;
  assert(!commandSchema.safeParse({ ...revoke, confirmed: false }).success);
  assert(!commandSchema.safeParse({ ...revoke, role: "Manager" }).success);
  assert.throws(() => apply(changed, manager.id, revoke), { status: 403 });
  assert.throws(() => apply(changed, manager.id, { ...revoke, employeeId: "e1", revision: 0 }), { status: 403 });
  assert.throws(() => apply(changed, "e3", revoke), { status: 403 });
  assert.throws(() => apply(changed, "e1", { ...revoke, revision: 0 }), stale);
  const restored = apply(changed, "e1", revoke);
  assert.deepEqual(person(restored, manager.id), { ...manager, accessRevision: 2 });
  assert.equal(restored.accessHistory?.[0].detail, "Administrator → Manager");
  assert(!hasPage(person(restored, manager.id), "board"));
  assert.throws(() => apply(restored, "e1", { ...revoke, revision: 2 }), stale);
  assert.throws(() => apply(restored, manager.id, promote), { status: 403 });
});

test("roles take effect immediately, preserve custom job titles and reject stale edits", () => {
  const before = createSeed();
  const changed = apply(before, "e1", promote);
  assert.equal(person(changed).role, "Manager");
  assert.equal(person(changed).title, person(before).title);
  assert.equal(person(changed).accessRevision, 1);
  assert(!hasPage(person(before), "reports"));
  assert(fullPage(person(changed), "reports"));
  assert.deepEqual(scopedWorkspace(before, "e3").tasks, scopedWorkspace(changed, "e3").tasks);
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
  assert(!hasPage(person(restored), "reports"));
  assert(fullPage(person(restored), "work"));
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

test("transfers compare the preview with current work and removal signs the member out", () => {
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
  assert.throws(() => scopedWorkspace(removed, "e3"), { status: 401 });
  assert(workspaceSchema.safeParse(removed).success);
});

test("only a current administrator can restore the same removed identity, without undoing transfers", () => {
  const state = createSeed();
  person(state).pageAccess = { messages: false, projects: true };
  const paused = apply(state, "e1", deactivate);
  const removed = apply(paused, "e1", { ...remove, toId: "e6", revision: 1, expected });
  const invite = { type: "inviteUser", input: {
    name: "Different name", email: person(removed).email.toUpperCase(), role: "Manager",
  } } as const;
  assert.throws(() => apply(paused, "e1", invite), /Deactivated Users/);
  assert.throws(() => apply(removed, "e1", invite), /Removed Users/);
  const restore = { type: "reactivateMember", employeeId: "e3", revision: 2 } as const;
  assert.throws(() => apply(removed, "e2", restore), { status: 403 });
  assert.throws(() => apply(removed, "e1", { ...restore, revision: 1 }), stale);
  for (const change of [promote, deactivate, transfer, remove]) {
    assert.throws(() => apply(removed, "e1", { ...change, revision: 2 }), stale);
  }
  const active = workspaceSchema.parse(apply(removed, "e1", restore));
  assert.deepEqual(person(active), { ...person(state), accessRevision: 3, accessStatus: "active" });
  assert.equal(scopedWorkspace(active, "e3").viewerId, "e3");
  assert.deepEqual(active.tasks, removed.tasks);
  assert.deepEqual(active.invitations, state.invitations);
  assert.equal(active.employees.length, state.employees.length);
  assert.equal(active.accessHistory?.[0].action, "Reactivated");
  assert.match(active.accessHistory![0].detail, /Restored removed account/);
  assert.throws(() => apply(active, "e1", invite), { code: "DUPLICATE_EMAIL" });
  assert.throws(() => apply(active, "e1", { ...restore, revision: 3 }), stale);
});

test("permanent deletion requires confirmation and a current, removed account", () => {
  const state = createSeed();
  for (const invalid of [{ confirmed: false }, { confirmed: undefined }, { revision: undefined }, { toId: "e6" }]) {
    assert(!commandSchema.safeParse({ ...erase, ...invalid }).success);
  }
  assert.throws(() => apply(state, "e1", erase), stale);
  const paused = apply(state, "e1", deactivate);
  assert.throws(() => apply(paused, "e1", { ...erase, revision: 1 }), stale);
  const removed = apply(paused, "e1", { ...remove, revision: 1, expected, toId: "e6" });
  const confirmed = { ...erase, revision: 2 };
  assert.throws(() => apply(removed, "e2", confirmed), { status: 403 });
  assert.throws(() => apply(removed, "e1", erase), stale);
  const restored = apply(removed, "e1", { type: "reactivateMember", employeeId: "e3", revision: 2 });
  assert.throws(() => apply(restored, "e1", confirmed), stale);
  const deleted = workspaceSchema.parse(apply(removed, "e1", confirmed));
  assert.equal(person(deleted), undefined);
  assert.equal(deleted.tasks[0].assigneeId, "e6");
  assert(!deleted.projects[0].memberIds.includes("e3"));
  assert(!deleted.notifications.some(n => n.recipientId === "e3"));
  assert.equal(deleted.accessHistory?.[0].action, "Deleted");
  assert.equal(deleted.accessHistory?.[0].actorId, "e1");
  assert(deleted.accessHistory?.every(e => e.target === "Deleted user" && !e.targetId && !e.email));
  assert.throws(() => scopedWorkspace(deleted, "e3"), { status: 401 });
  assert.throws(() => apply(deleted, "e1", confirmed), { status: 404 });
  assert.throws(() => apply(deleted, "e1", { type: "reactivateMember", employeeId: "e3", revision: 2 }), { status: 404 });
  assert.equal(person(removed).accessStatus, "removed");
});

test("deletion does not orphan work reopened since removal", () => {
  const state = createSeed();
  state.tasks[0].status = "Done";
  const removed = apply(state, "e1", remove);
  const reopened = apply(removed, "e1", { type: "updateTask", taskId: "t1", input: { status: "To Do" } });
  assert.throws(() => apply(reopened, "e1", { ...erase, revision: 1 }), { code: "TRANSFER_REQUIRED", status: 409 });
  const assigned = apply(reopened, "e1", { type: "updateTask", taskId: "t1", input: { assigneeId: "e6" } });
  assert.equal(apply(assigned, "e1", { ...erase, revision: 1 }).tasks[0].assigneeId, "e6");
});

test("deletion preserves shared history, clears rules and keeps archived work usable", () => {
  const state = createSeed();
  state.projects[0].archived = true;
  state.projects[0].ownerId = "e3";
  const [task, done] = state.tasks;
  done.status = "Done";
  done.assigneeId = "e3";
  task.comments.push({ id: "comment", authorId: "e3", body: "Keep this", createdAt: task.createdAt,
    likedBy: ["e3", "e2"], seenBy: ["e3"] });
  const board = state.boards.tasks;
  board.rules.push({ id: "rule", field: "person", when: "In Progress", value: "e3" });
  board.columns.push({ id: "watchers", type: "people", name: "Watchers", width: 160 });
  board.cells.t1 = { watchers: packList(["e3", "e4"]) };
  const removed = apply(state, "e1", remove);
  const deleted = apply(removed, "e1", { ...erase, revision: 1 });
  assert.equal(deleted.boards.tasks.rules.length, 0);
  assert.equal(deleted.boards.tasks.cells.t1.watchers, packList(["e4"]));
  assert.deepEqual(deleted.tasks[0].comments[0], { ...task.comments[0], authorId: "deleted", likedBy: ["e2"], seenBy: [] });
  const restored = apply(deleted, "e1", { type: "archiveRows", board: "projects", ids: ["p1"], archived: false });
  assert.equal(restored.projects[0].ownerId, "e1");
  assert.equal(restored.tasks[0].assigneeId, "e1");
  assert.equal(restored.tasks[1].assigneeId, "deleted");
  const edited = apply(restored, "e1", { type: "updateProject", projectId: "p1", input: { name: "Edited" } });
  assert.doesNotThrow(() => apply(edited, "e1", { type: "updateTask", taskId: done.id, input: { title: "Edited" } }));
  assert.throws(() => apply(edited, "e1", { type: "updateTask", taskId: task.id, input: { assigneeId: "deleted" } }));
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
    { type: "createMistake", input: { memberId: "e3", dateFound: "2030-03-01", detail: "Wrong date",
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
