import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type TaskInput } from "../src/lib/domain";
import { MockCastleApi, applyCommand } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";

const clock = new Date("2026-12-10T15:00:00.000Z");
test("only admins issue invitations and closed invitations cannot grant access", () => {
  const state = createSeed(clock);
  const command = { type: "inviteUser", input: { name: "Alex", email: "Alex@example.test", role: "Employee" } } as const;
  assert.throws(() => applyCommand(state, command, "e2"), /cannot make/);
  const pending = applyCommand(state, command);
  assert.throws(() => applyCommand(pending, command), /already/);
  const invitationId = pending.invitations[0].id;
  const closed = applyCommand(pending, { type: "revokeInvitation", invitationId });
  assert.throws(() => applyCommand(closed, { type: "acceptInvitation", invitationId }), /no longer pending/);
  const accepted = applyCommand(pending, { type: "acceptInvitation", invitationId });
  assert.throws(() => applyCommand(accepted, { type: "acceptInvitation", invitationId }), /no longer pending/);
});
const input: TaskInput = {
  title: "Confirm supplier coverage", description: "Review supplier scope with delivery.",
  projectId: "p1", assigneeId: "e3", priority: "Medium", dueDate: "2026-12-11", effort: 3, status: "To Do",
};

test("seed has coherent relationships and date-relative operational data", () => {
  const sample = workspaceSchema.parse(createSeed(clock));
  assert.equal(sample.employees.length, 7);
  assert.equal(sample.projects.length, 2);
  assert.equal(sample.tasks.length, 3);
  assert.deepEqual(sample.tasks.map(t => [sample.employees.find(e => e.id === t.assigneeId)?.name, t.title]), [["Joey","Statement Task"], ["Ahl","Listing Creation Task"], ["Dennis","Cleaning Coordination Task"]]);
  for (const task of sample.tasks) {
    assert.ok(sample.employees.some((e) => e.id === task.assigneeId));
    assert.ok(sample.projects.find((p) => p.id === task.projectId)?.memberIds.includes(task.assigneeId));
  }
  assert.ok(sample.tasks.some((t) => t.dueDate > "2026-12-10" && t.status !== "Done"));
  assert.notEqual(sample.tasks[0].dueDate, createSeed(new Date("2027-01-01T15:00:00Z")).tasks[0].dueDate);
});

test("creation, submission, change requests and approval share a consistent workspace", async () => {
  const api = new MockCastleApi(createSeed(clock));
  const created = await api.execute({ type: "createTask", input, subtasks: ["Check the terms"] });
  const taskId = created.tasks[0].id;
  assert.equal(created.tasks.length, 4);
  assert.equal(created.tasks[0].subtasks.length, 1);
  assert.equal(created.notifications[0].recipientId, input.assigneeId);
  api.setActor("e3");
  const submitted = await api.execute({ type: "submitTask", taskId, note: "Supplier terms attached.", attachment: "terms.pdf" });
  assert.equal(submitted.tasks[0].status, "In Review");
  assert.equal(submitted.tasks[0].attachments[0].name, "terms.pdf");
  await assert.rejects(api.execute({ type: "submitTask", taskId, note: "Again" }), { code: "INVALID_STATUS" });
  api.setActor("e2");
  await assert.rejects(api.execute({ type: "reviewTask", taskId, decision: "changes", feedback: "" }), /Describe/);
  const returned = await api.execute({ type: "reviewTask", taskId, decision: "changes", feedback: "Include the expiry date." });
  assert.equal(returned.tasks[0].status, "In Progress");
  assert.equal(returned.tasks[0].comments.at(-1)?.body, "Include the expiry date.");
  api.setActor("e3");
  await api.execute({ type: "submitTask", taskId, note: "The expiry date is included." });
  api.setActor("e4");
  const approved = await api.execute({ type: "reviewTask", taskId, decision: "approve", feedback: "Verified." });
  assert.equal(approved.tasks[0].comments.at(-1)?.authorId, "e4");
  assert.equal(approved.tasks[0].status, "Done");
  assert.ok(approved.tasks[0].completedAt);
  assert.equal(approved.tasks[0].submissions.length, 2);
  assert.equal(workspaceSchema.safeParse(approved).success, true);
});

test("invalid references, dates and unsolicited identity fields fail validation", () => {
  const original = createSeed(clock);
  assert.throws(() => applyCommand(original, { type: "createTask", input: { ...input, projectId: "missing" } }), /Project/);
  assert.equal(original.tasks.length, 3);
  assert.equal(commandSchema.safeParse({ type: "createTask", input: { ...input, dueDate: "2026-02-31" } }).success, false);
  assert.equal(commandSchema.safeParse({ type: "readAll", role: "Administrator" }).success, false);
});

test("employees with Tasks access can change status and manage other assignments", async () => {
  const api = new MockCastleApi(createSeed(clock));
  api.setActor("e3");
  const created = await api.execute({ type: "createTask", input });
  const taskId = created.tasks[0].id;
  const done = await api.execute({ type: "updateTask", taskId, input: { status: "Done" } });
  assert.equal(done.tasks[0].status, "Done");
  const pending = await api.execute({ type: "createTask", input: { ...input, status: "In Review" } });
  assert.equal(pending.tasks[0].status, "In Review");
  const otherTask = created.tasks.find(t => t.projectId === "p1" && t.assigneeId !== "e3")!;
  const edited = await api.execute({ type: "updateTask", taskId: otherTask.id, input: { title: "Updated by Joey" } });
  assert.equal(edited.tasks.find(task => task.id === otherTask.id)?.title, "Updated by Joey");
});

test("demo persistence preserves edits and isolates preferences and read state by viewer", async () => {
  const entries = new Map<string, string>();
  const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); } };
  const api = new MockCastleApi(createSeed(clock), storage);
  api.setActor("e3");
  await api.execute({ type: "updateSettings", input: { displayName: "Joey B.", desktopNotifications: true } });
  await api.execute({ type: "readAll" });
  await assert.rejects(api.execute({ type: "updateSettings", input: { organization: "Other Org" } }), /current demo role/);
  const restored = new MockCastleApi(createSeed(clock), storage);
  const admin = await restored.getWorkspace();
  assert.equal(admin.settings.displayName, "Arfey Li");
  assert.ok(admin.notifications.some((n) => n.recipientId === "e1" && !n.read));
  restored.setActor("e3");
  const joey = await restored.getWorkspace();
  assert.equal(joey.settings.displayName, "Joey B.");
  assert.equal(joey.settings.desktopNotifications, true);
  assert.ok(joey.notifications.filter((n) => n.recipientId === "e3").every((n) => n.read));
});
