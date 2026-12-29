import assert from "node:assert/strict";
import test from "node:test";
import { workspaceSchema, type BoardAction, type BoardImportCommand, type StandaloneAutomation, type Workspace } from "../src/lib/domain";
import { applyCommand, MockCastleApi } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { acceptVerifiedInvitation, applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";

const boardId = crypto.randomUUID();
const pending = "Pending Verification";
const tracker: BoardImportCommand = {
  type: "importBoard", id: boardId, name: "New Listings Creation Tracker", shared: true,
  columns: [
    { id: "name", name: "Title", type: "text", width: 300 },
    { id: "c3", name: "Type", type: "label", width: 130, options: ["New Listing", "Relist", "Recreation"] },
    { id: "c4", name: "Listing Status", type: "label", width: 180, options: [pending, "Verified"] },
  ],
  groups: [{ id: "todo", name: "To do", color: "#976aff" }, { id: "done", name: "Done", color: "#00bc55" }],
  rows: [
    { id: "a", groupId: "todo", cells: { name: "82 Elm", c3: "Relist" } },
    { id: "child", groupId: "todo", parentId: "a", cells: { name: "Photos" } },
    { id: "b", groupId: "done", cells: { name: "43 Canoe", c4: pending } },
  ],
};
const start = () => apply(createSeed(), "e1", tracker);
const board = (state: Workspace) => state.boards.standalone![0];
const reload = (state: Workspace) => workspaceSchema.parse(JSON.parse(JSON.stringify(state)));
function change(state: Workspace, action: BoardAction, actor = "e3") {
  return apply(state, actor, { type: "changeBoard", boardId, revision: board(state).revision ?? 0, action });
}
const editStatus = { type: "editBoardItem", boardId, rowId: "a", columnId: "c4", value: pending } as const;
const add = { type: "addBoardItem", boardId, name: "Unit 7" } as const;

function assertAssignment(before: Workspace, after: Workspace, recipientId: string, item: string) {
  assert.equal(after.tasks.length, before.tasks.length + 1);
  const [task] = after.tasks;
  assert.equal(task.assigneeId, recipientId);
  assert.equal(task.status, "To Do");
  assert.ok(task.title.includes(item));
  assert.ok(task.activity.some(entry => entry.taskId === task.id));
  const recipient = scopedWorkspace(after, recipientId);
  assert.ok(recipient.tasks.some(t => t.id === task.id));
  const alerts = recipient.notifications.filter(n => n.taskId === task.id);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, "Assignment");
  assert.equal(alerts[0].read, false);
  assert.ok(!scopedWorkspace(after, "e1").notifications.some(n => n.taskId === task.id));
}

test("tracker defaults resolve member names on existing boards without backfilling imported items", () => {
  const seed = createSeed();
  // Real workspace member IDs differ from those in the demo.
  seed.employees.find(p => p.id === "e4")!.name = "Amy";
  seed.employees.find(p => p.id === "e2")!.name = "Raj";
  seed.employees.find(p => p.id === "e5")!.name = "Ahl";
  seed.employees.find(p => p.id === "e7")!.name = "Reyman Casio";
  const state = apply(seed, "e1", tracker);
  assert.deepEqual(state.tasks, seed.tasks);
  assert.deepEqual(state.notifications, seed.notifications);
  delete board(state).automations;
  const created = apply(reload(state), "e3", add);
  assertAssignment(state, created, "e5", add.name);
  const changed = apply(reload(created), "e3", editStatus);
  assertAssignment(created, changed, "e7", "82 Elm");

  const other = apply(seed, "e1", { ...tracker, name: "Claims" });
  assert.deepEqual(apply(other, "e3", add).tasks, seed.tasks);
  assert.deepEqual(apply(other, "e3", editStatus).tasks, seed.tasks);
});

test("every Type, including a blank Type, creates one task even if the item starts at Pending Verification", () => {
  let state = start();
  for (const type of ["New Listing", "Relist", "Recreation", ""]) {
    const action = { kind: "saveItem", name: "Room 26", cells: { c3: type, c4: pending } } as const;
    const command = { type: "changeBoard", boardId, revision: board(state).revision ?? 0, action } as const;
    const created = apply(state, "e3", command);
    assertAssignment(state, created, "e4", action.name);
    assert.throws(() => apply(created, "e3", command), { code: "STALE_BOARD" });
    state = created;
  }
  const child = change(state, { kind: "saveItem", parentId: "a", name: "Another photo", cells: {} });
  assert.deepEqual(child.tasks, state.tasks);
  const long = apply(state, "e3", { ...add, name: "🏡".repeat(9000) });
  assert.equal(long.tasks.length, state.tasks.length + 1);
  assert.ok(long.tasks[0].title.length <= 180);
  assert.doesNotMatch(long.tasks[0].title, /[\uD800-\uDFFF]/u);
  assert.doesNotThrow(() => reload(long));
});

test("inline, form and bulk edits trigger verification only on an actual status transition", () => {
  const state = start();
  const changed = apply(state, "e3", { ...editStatus, expectedValue: "" });
  assertAssignment(state, changed, "e2", "82 Elm");
  assert.throws(() => apply(changed, "e3", { ...editStatus, expectedValue: "" }), { code: "STALE_CELL" });
  const same = apply(changed, "e3", editStatus);
  const unrelated = apply(same, "e3", { ...editStatus, columnId: "c3", value: "Recreation" });
  assert.deepEqual(unrelated.tasks, changed.tasks);
  assert.deepEqual(unrelated.notifications, changed.notifications);

  const form = { kind: "saveItem", rowId: "a", name: "82 Elm", groupId: "todo" } as const;
  const verified = change(unrelated, { ...form, cells: { c4: "Verified" } });
  assert.deepEqual(verified.tasks, changed.tasks);
  assertAssignment(verified, change(verified, { ...form, cells: { c4: pending } }), "e2", "82 Elm");

  const batch: BoardAction = { kind: "setCells", rowIds: ["a", "b", "child"], columnId: "c4", value: pending };
  const bulk = change(verified, batch);
  assertAssignment(verified, bulk, "e2", "82 Elm");
  assert.deepEqual(change(bulk, batch).tasks, bulk.tasks);
});

test("copies of items and groups create work for new parent rows only, and restore does not replay creation", () => {
  const state = start();
  const copied = change(state, { kind: "duplicateItems", rowIds: ["b"] });
  assertAssignment(state, copied, "e4", "43 Canoe");
  const group = change(copied, { kind: "duplicateGroup", groupId: "todo" });
  assertAssignment(copied, group, "e4", "82 Elm");
  const archived = change(group, { kind: "archiveItems", rowIds: ["a"] });
  assert.deepEqual(change(archived, { kind: "restoreItems", rowIds: ["a"] }).tasks, group.tasks);
});

const custom: StandaloneAutomation = {
  id: "custom", name: "Route new listings", enabled: true, trigger: { kind: "created" },
  action: { kind: "task", title: "Prepare {item}", recipientId: "e5", priority: "High", dueDays: 2, effort: 3 },
};
const setRules = (...automations: StandaloneAutomation[]): BoardAction => ({ kind: "setAutomations", automations });

test("custom task settings, edits, pausing and clearing all rules persist across demo sessions", async () => {
  const data = new Map<string, string>();
  const seed = start();
  seed.boards.tasks.groups.push({ id: "queue", name: "Incoming", color: "#00bc55" });
  const open = () => new MockCastleApi(seed, {
    getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); },
  });
  const save = async (...rules: StandaloneAutomation[]) => {
    const api = open();
    const revision = board(await api.getWorkspace()).revision ?? 0;
    await api.execute({ type: "changeBoard", boardId, revision, action: setRules(...rules) });
    assert.deepEqual(board(await open().getWorkspace()).automations, rules);
  };
  assert.ok(custom.action.kind === "task");
  const action = { ...custom.action, groupId: "queue" };
  await save({ ...custom, action });
  const initial = await open().execute(add);
  assert.equal(initial.tasks[0].title, "Prepare Unit 7");
  assert.equal(initial.tasks[0].assigneeId, "e5");
  assert.equal(initial.tasks[0].priority, "High");
  assert.equal(initial.tasks[0].effort, 3);
  assert.equal(initial.boards.tasks.membership[initial.tasks[0].id], "queue");
  const edited = { ...custom, action: { ...action, recipientId: "e7" } };
  await save(edited);
  const reassigned = reload(await open().execute(add));
  assertAssignment(initial, reassigned, "e7", add.name);
  await save({ ...edited, enabled: false });
  assert.deepEqual((await open().execute(add)).tasks, reassigned.tasks);
  await save();
  assert.deepEqual((await open().execute(add)).tasks, reassigned.tasks);
  assert.deepEqual((await open().execute(editStatus)).tasks, reassigned.tasks);
});

test("conditional notifications link to the item and a matching move keeps its subitems together", () => {
  const state = apply(createSeed(), "e1", { ...tracker, name: "Claims" });
  const rule = { enabled: true, trigger: { kind: "changed", columnId: "c4" }, condition: { columnId: "c3", value: "Relist" } } as const;
  const configured = change(state, setRules(
    { ...rule, id: "notify", name: "Notify", action: { kind: "notify", recipientId: "e5", message: "{board} · {item} · {value}" } },
    { ...rule, id: "move", name: "Move", action: { kind: "move", groupId: "done" } },
  ));
  const other = apply(configured, "e3", { ...editStatus, rowId: "b", value: "Verified" });
  assert.deepEqual(other.notifications, state.notifications);
  const changed = applyCommand(other, editStatus);
  assert.deepEqual(changed.tasks, state.tasks);
  assert.ok(board(changed).rows.every(r => r.groupId === "done"));
  const alerts = scopedWorkspace(reload(changed), "e5").notifications.filter(n => n.boardId === boardId);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].rowId, "a");
  assert.ok([alerts[0].title, alerts[0].body].join(" ").includes("Claims · 82 Elm · " + pending));
  assert.deepEqual(applyCommand(changed, editStatus).notifications, changed.notifications);
});

test("editing rules requires both pages and a current revision, and an unreachable recipient cannot receive work", () => {
  const state = start();
  const action = setRules(custom);
  state.employees.find(p => p.id === "e3")!.pageAccess = { work: false };
  state.employees.find(p => p.id === "e6")!.pageAccess = { board: false };
  for (const id of ["e3", "e6"]) assert.throws(() => change(state, action, id), { status: 403 });
  assert.throws(() => apply(state, "e1", { type: "changeBoard", boardId, action }));
  const saved = change(state, action, "e1");
  const revision = board(state).revision ?? 0;
  assert.throws(() => apply(saved, "e1", { type: "changeBoard", boardId, action, revision }), { code: "STALE_BOARD" });
  saved.employees.find(p => p.id === "e5")!.accessStatus = "deactivated";
  assert.throws(() => change(saved, action, "e1"), { code: "INVALID_AUTOMATION" });
  const skipped = apply(saved, "e1", add);
  assert.deepEqual(skipped.tasks, saved.tasks);
  assert.deepEqual(skipped.notifications, saved.notifications);
  assert.equal(board(skipped).rows.at(-1)?.cells.name, add.name);
});

function invitedTracker() {
  const seed = createSeed();
  seed.employees.find(p => p.id === "e4")!.name = "Former teammate";
  seed.boards.tasks.groups = [{ id: "queue", name: "To Do", color: "#976aff" }];
  const invited = apply(seed, "e1", {
    type: "inviteUser", input: { name: "Ahl", email: "new.member@example.org", role: "Employee" },
  });
  return apply(invited, "e1", tracker);
}

test("pending invitation queues new assignments and accepting it creates them once for the verified account", () => {
  const seed = invitedTracker();
  const invitationId = seed.invitations[0].id;
  const pending = apply(seed, "e3", add);
  assert.deepEqual(pending.tasks, seed.tasks);
  assert.deepEqual(pending.notifications, seed.notifications);
  assert.equal(board(pending).queuedTasks?.length, 1);
  const manager = scopedWorkspace(pending, "e2");
  assert.deepEqual(manager.invitations, []);
  assert.equal(manager.pendingTaskAssignees?.[0].name, "Ahl");
  assert.ok(!JSON.stringify(manager).includes("new.member@example.org"));
  const saved = change(pending, setRules(...board(manager).automations!));
  const verified = apply(saved, "e3", editStatus);
  assertAssignment(saved, verified, "e2", "82 Elm");
  const joined = acceptVerifiedInvitation(reload(verified), invitationId);
  assertAssignment(verified, joined, joined.viewerId, add.name);
  assert.equal(joined.boards.tasks.membership[joined.tasks[0].id], "queue");
  assert.equal(joined.tasks[0].standaloneOwnerId, "e3");
  assert.equal(board(joined).queuedTasks, undefined);
  assert.throws(() => acceptVerifiedInvitation(joined, invitationId), { code: "INVITATION_CLOSED" });
  const more = apply(reload(joined), "e3", add);
  assertAssignment(joined, more, joined.viewerId, add.name);
});

test("cancelling queued work, revoking invitations or deleting items does not leave future assignments behind", () => {
  const queued = apply(invitedTracker(), "e1", add);
  const invitationId = queued.invitations[0].id;
  const revoked = apply(queued, "e1", { type: "revokeInvitation", invitationId });
  assert.equal(board(revoked).queuedTasks?.length ?? 0, 0);
  for (const next of [
    change(queued, setRules()),
    change(queued, { kind: "deleteItems", rowIds: [board(queued).rows.at(-1)!.id] }),
    change(queued, { kind: "archiveItems", rowIds: [board(queued).rows.at(-1)!.id] }),
  ]) {
    const joined = acceptVerifiedInvitation(reload(next), invitationId);
    assert.deepEqual(joined.tasks, queued.tasks);
    assert.equal(board(joined).queuedTasks?.length ?? 0, 0);
  }
});

test("column and label renames preserve the rule without creating verification work", () => {
  const seed = start();
  const renamed = change(seed, {
    kind: "updateColumn", column: { ...tracker.columns[2], name: "Review", options: ["Ready", "Verified"] },
    labelMap: { [pending]: "Ready" },
  });
  assert.deepEqual(renamed.tasks, seed.tasks);
  const edited = apply(renamed, "e1", { ...editStatus, value: "Ready" });
  assertAssignment(renamed, edited, "e2", "82 Elm");
  assert.deepEqual(edited.tasks[0].boardSource, { boardId, rowId: "a" });
  edited.employees.find(p => p.id === "e2")!.pageAccess = { board: false };
  assert.equal(scopedWorkspace(edited, "e2").tasks[0].boardSource, undefined);
});

test("removing the To Do group keeps creation and verification active, with valid titles for pasted names", () => {
  const seed = createSeed();
  seed.boards.tasks.groups = [{ id: "todo", name: "To Do", color: "#00bc55" }];
  const imported = apply(seed, "e1", tracker);
  const removed = apply(imported, "e1", { type: "setBoardGroups", board: "tasks", groups: [] });
  assert.equal(board(removed).revision, 1);
  const created = apply(removed, "e3", add);
  assertAssignment(removed, created, "e4", add.name);
  const changed = apply(created, "e3", { ...editStatus, columnId: "name", value: " ".repeat(200) + "New address" });
  const verified = reload(apply(changed, "e3", editStatus));
  assertAssignment(changed, verified, "e2", "New address");
  assert.equal(verified.boards.tasks.membership[verified.tasks[0].id], undefined);
});

test("board-only users can trigger existing rules but cannot install new ones through a board name", () => {
  const seed = createSeed();
  seed.employees.find(p => p.id === "e3")!.pageAccess = { work: false };
  const imported = apply(seed, "e3", tracker);
  assert.deepEqual(apply(imported, "e3", add).tasks, seed.tasks);
  const authorized = apply(seed, "e1", tracker);
  assertAssignment(authorized, apply(authorized, "e3", add), "e4", add.name);
  const id = crypto.randomUUID();
  const duplicate = change(authorized, { kind: "duplicateBoard", id, name: tracker.name });
  assert.deepEqual(apply(duplicate, "e3", { ...add, boardId: id }).tasks, seed.tasks);
});
