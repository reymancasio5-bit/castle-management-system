import assert from "node:assert/strict";
import test from "node:test";
import { workspaceSchema, type Command, type MistakeInput } from "../src/lib/domain";
import { createSeed } from "../src/lib/seed";
import { acceptVerifiedInvitation, applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";

test("only the authenticated member can act and settings cannot replace the login email", () => {
  const state = createSeed();
  assert.throws(() => scopedWorkspace(state, "unknown"), { status: 401 });
  assert.throws(() => apply(state, "unknown", { type: "readAll" }), { status: 401 });
  assert.throws(() => apply(state, "e3", { type: "readAll", demoActorId: "e1" }), { code: "INVALID_ACTOR" });
  assert.throws(() => apply(state, "e3", { type: "readAll", role: "Administrator" } as Command), { status: 400 });
  assert.throws(() => apply(state, "e3", { type: "updateSettings", input: { email: "admin@example.org" } }), { status: 403 });
  assert.throws(() => apply(state, "e3", { type: "updateSettings", input: { organization: "Another" } }), { status: 403 });
  const changes = apply(state, "e3", { type: "updateSettings", input: {
    displayName: "Joey Smith", desktopNotifications: true, email: state.employees[2].email,
  } });
  const joey = scopedWorkspace(changes, "e3");
  assert.equal(joey.settings.displayName, "Joey Smith");
  assert.equal(joey.settings.desktopNotifications, true);
  const admin = scopedWorkspace(changes, "e1");
  assert.deepEqual(admin.settings, state.settings);
  assert.equal(admin.employees.find(p => p.id === "e3")?.desktopNotifications, undefined);
});

test("only administrators may issue or revoke invitations, and accepting one requires a separate token exchange", () => {
  const state = createSeed();
  const command: Command = {
    type: "inviteUser", input: { name: "Alex", email: "alex@example.org", role: "Employee", projectId: "p2" },
  };
  assert.throws(() => apply(state, "e2", command), { status: 403 });
  const next = apply(state, "e1", command);
  const invitationId = next.invitations[0].id;
  assert.equal(scopedWorkspace(next, "e1").invitations.length, 1);
  assert.deepEqual(scopedWorkspace(next, "e2").invitations, []);
  assert.throws(() => apply(next, "e1", { type: "acceptInvitation", invitationId }), { status: 403 });
  assert.throws(() => apply(next, "e2", { type: "revokeInvitation", invitationId }), { status: 403 });
  const revoked = apply(next, "e1", { type: "revokeInvitation", invitationId });
  assert.throws(() => acceptVerifiedInvitation(revoked, invitationId), { status: 409 });
  const accepted = acceptVerifiedInvitation(next, invitationId);
  const joined = scopedWorkspace(accepted, accepted.viewerId);
  assert.equal(joined.settings.email, "alex@example.org");
  assert.deepEqual(joined.projects.map(p => p.id), ["p1", "p2"]);
  assert.deepEqual(joined.projects.filter(p => p.memberIds.includes(joined.viewerId)).map(p => p.id), ["p2"]);
  assert.throws(() => acceptVerifiedInvitation(accepted, invitationId), { status: 409 });
  assert.equal(next.invitations[0].status, "Pending");
});

test("default access includes shared work across projects while notifications stay personal", () => {
  const mistake: MistakeInput = {
    memberId: "e3", dateFound: "2026-12-10", detail: "Recheck totals",
    severity: "Medium", status: "Open", repeat: false,
  };
  let state = apply(createSeed(), "e2", { type: "createMistake", input: mistake });
  state = apply(state, "e2", { type: "createMistake", input: { ...mistake, memberId: "e4" } });
  state = apply(state, "e1", { type: "createThread", projectId: "p2", title: "Other project", body: "Test" });
  const employee = scopedWorkspace(state, "e3");
  assert.deepEqual(employee.projects, state.projects);
  assert.deepEqual(employee.tasks, state.tasks);
  assert.deepEqual(employee.mistakes, state.mistakes);
  assert.deepEqual(employee.notifications.map(n => n.recipientId), ["e3"]);
  assert.deepEqual(employee.threads, state.threads);
  assert.deepEqual(employee.activity, state.activity);
  assert.ok(employee.employees.some(p => p.id === "e6"));
  const manager = scopedWorkspace(state, "e2");
  assert.deepEqual(manager.threads, state.threads);
  assert.equal(manager.tasks.length, 3);
  assert.equal(manager.mistakes.length, 2);
  assert.equal(scopedWorkspace(state, "e1").threads.length, 1);
  const comment = apply(state, "e3", { type: "commentTask", taskId: "t2", body: "Test" });
  assert.equal(comment.tasks[1].comments[0].authorId, "e3");
  assert.throws(() => apply(state, "e3", { type: "readNotification", notificationId: "t1e1" }), { status: 403 });
  const replied = apply(state, "e2", { type: "replyThread", threadId: state.threads[0].id, body: "Test" });
  assert.equal(replied.threads[0].comments[0].authorId, "e2");
  const moved = apply(state, "e2", { type: "updateTask", taskId: "t1", input: { projectId: "p2" } });
  assert.equal(moved.tasks[0].projectId, "p2");
  const archived = apply(state, "e2", { type: "archiveRows", board: "projects", ids: ["p1", "p2"], archived: true });
  assert(archived.projects.every(project => project.archived));
  assert.equal(state.projects[0].archived, undefined);
  assert.ok(workspaceSchema.safeParse(employee).success);
});

test("scoped reads protect nested activity and board references, membership, archives and automation rules", () => {
  const state = createSeed();
  state.tasks[0].activity.push({ ...state.activity[0], projectId: "missing", text: "Old project" });
  state.employees[2].pageAccess = { projects: false };
  const tasks = state.boards.tasks;
  for (const type of ["dependencies", "connect", "mirror", "people"]) {
    tasks.columns.push({ id: type, type, name: type, width: 100 });
  }
  tasks.cells.t1 = { dependencies: '["t2"]', connect: '["p1","p2"]', mirror: '["p2","name"]', people: '["e3","e6"]' };
  tasks.cells.t2 = { dependencies: '["t3"]' };
  tasks.membership = { t1: "group", t2: "group" };
  tasks.order = ["t2", "t1"];
  tasks.rules = [{ id: "r", when: "Done", field: "person", value: "e6" }];
  const employee = scopedWorkspace(state, "e3");
  assert.equal(employee.tasks[0].activity.length, 1);
  assert.deepEqual(employee.boards.tasks.cells, {
    t1: { dependencies: '["t2"]', people: '["e3","e6"]' }, t2: { dependencies: '["t3"]' },
  });
  assert.deepEqual(employee.boards.tasks.order, tasks.order);
  assert.deepEqual(employee.boards.tasks.membership, tasks.membership);
  assert.deepEqual(employee.boards.tasks.rules, tasks.rules);
  assert.deepEqual(scopedWorkspace(state, "e2").boards.tasks.order, tasks.order);
  assert.equal(scopedWorkspace(state, "e1").boards.tasks.cells.t1.mirror, tasks.cells.t1.mirror);
  const archived = apply(state, "e2", { type: "archiveRows", board: "projects", ids: ["p1"], archived: true });
  assert.equal(scopedWorkspace(archived, "e2").projects[0].archived, true);
  assert.deepEqual(scopedWorkspace(archived, "e3").projects.map(p => p.id), ["p2"]);
  assert.deepEqual(scopedWorkspace(archived, "e2").boards.tasks.cells, {});
  assert.deepEqual(scopedWorkspace(archived, "e1").tasks, []);
  assert.equal(archived.tasks.length, 3);
});

test("custom board writes cannot create unauthorized links, retype a reference column or forge someone else’s vote", () => {
  const state = createSeed();
  const board = "tasks";
  const tasks = state.boards.tasks;
  tasks.columns.push({ id: "projectLinks", type: "connect", name: "Projects", width: 100 });
  tasks.columns.push({ id: "votes", type: "vote", name: "Votes", width: 100 });
  const cell = { type: "setBoardCell", board, rowId: "t1", columnId: "projectLinks", value: '["p2"]' } as const;
  const blocked = apply(state, "e1", { type: "setPageAccess", employeeId: "e3", revision: 0, pageAccess: { projects: false } });
  assert.throws(() => apply(blocked, "e3", cell), { status: 403, code: "INVALID_REFERENCE" });
  assert.throws(() => apply(state, "e3", {
    type: "setBoardColumns", board,
    columns: tasks.columns.map(c => c.id === "projectLinks" ? { ...c, type: "text" } : c),
  }), { code: "INVALID_COLUMN_TYPE" });
  assert.throws(() => apply(state, "e3", { ...cell, columnId: "votes", value: '["e1"]' }), { status: 403 });
  const voted = apply(state, "e3", { ...cell, columnId: "votes", value: '["e3"]' });
  assert.throws(() => apply(voted, "e2", { ...cell, columnId: "votes", value: "" }), { status: 403 });
  const linked = apply(voted, "e3", cell);
  assert.deepEqual(linked.boards.tasks.cells.t1, { votes: '["e3"]', projectLinks: '["p2"]' });
});

test("one stored state survives approval, automation and multiple scoped reads", () => {
  const state = createSeed();
  state.boards.tasks.rules = [{ id: "assign", when: "Done", field: "person", value: "e6" }];
  const submitted = apply(state, "e3", { type: "submitTask", taskId: "t1", note: "Ready" });
  assert.equal(scopedWorkspace(submitted, "e2").notifications[0].kind, "Review request");
  const review = { type: "reviewTask", taskId: "t1", decision: "approve", feedback: "Great." } as const;
  const blocked = apply(submitted, "e1", { type: "setPageAccess", employeeId: "e3", revision: 0, pageAccess: { work: false } });
  assert.throws(() => apply(blocked, "e3", review), { status: 403 });
  assert.equal(apply(submitted, "e4", review).tasks[0].comments[0].authorId, "e4");
  const approved = apply(submitted, "e2", review);
  assert.equal(approved.tasks[0].status, "Done");
  assert.equal(approved.tasks[0].assigneeId, "e6");
  assert.equal(scopedWorkspace(approved, "e3").tasks[0].assigneeId, "e6");
  assert.equal(scopedWorkspace(approved, "e6").tasks[0].comments[0].authorId, "e2");
  assert.equal(scopedWorkspace(approved, "e1").projects.length, 2);
  assert.equal(state.tasks[0].status, "To Do");
});

test("a submission in an employee-owned project reaches a reviewer who can open the task", () => {
  const state = createSeed();
  const changed = apply(state, "e1", { type: "updateProject", projectId: "p1", input: { ownerId: "e4" } });
  const submitted = apply(changed, "e3", { type: "submitTask", taskId: "t1", note: "Please review" });
  const reviewer = scopedWorkspace(submitted, "e4");
  assert.equal(reviewer.notifications[0].kind, "Review request");
  assert.equal(reviewer.notifications[0].taskId, "t1");
  assert.ok(reviewer.tasks.some(t => t.id === "t1"));
});

test("duplicating a full-length Unicode title leaves valid text for PostgreSQL", () => {
  const state = createSeed();
  state.tasks[0].title = "a".repeat(172) + "📋 work";
  const copy = apply(state, "e3", { type: "duplicateRows", board: "tasks", ids: ["t1"] });
  assert.equal(copy.tasks[0].title, "a".repeat(172) + " (copy)");
  assert.ok(workspaceSchema.safeParse(copy).success);
});
