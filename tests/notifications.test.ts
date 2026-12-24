import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type Notification } from "../src/lib/domain";
import { alertActionSchema, alertResponse, applyAlertReads } from "../src/lib/listing-alert-reads";
import { MockCastleApi } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";

const unread = (notificationId: string) => ({ type: "unreadNotification" as const, notificationId });

function reminder(id: string, recipientId = "e6"): Notification {
  return {
    id, recipientId, listingId: "listing-1", kind: "Reminder", title: "Preparation",
    body: "Complete the checklist", createdAt: "2026-12-24T12:00:00.000Z", read: false,
  };
}

test("onboarding read receipts are personal, expire with the reminder and do not suppress a new escalation", () => {
  const items = [reminder("yellow"), reminder("milestone"), reminder("someone-else", "e1")];
  const key = (id: string) => "receipt-" + id;
  const all = applyAlertReads(items, "e6", ["old"], { type: "markAllAlerts", viewerId: "e6" }, key);
  assert.deepEqual(all.reads, ["receipt-yellow", "receipt-milestone"]);
  assert.ok(all.alerts.every(item => item.read && item.recipientId === "e6"));
  assert.equal(alertResponse.safeParse({ viewerId: "e6", alerts: all.alerts }).success, true);
  const current = [reminder("red"), reminder("milestone")];
  const loaded = applyAlertReads(current, "e6", all.reads, undefined, key);
  assert.deepEqual(loaded.alerts.map(item => item.read), [false, true]);
  assert.deepEqual(loaded.reads, ["receipt-milestone"]);
  const action = { type: "markAlert", viewerId: "e6", id: "milestone", read: false } as const;
  assert.deepEqual(applyAlertReads(current, "e6", all.reads, action, key).reads, []);
  assert.deepEqual(applyAlertReads(current, "e6", [], { ...action, read: true }, key).reads, loaded.reads);
  assert.deepEqual(applyAlertReads(current, "e6", [], { type: "markAllAlerts", viewerId: "e1" }, key).reads, []);
  assert.equal(alertActionSchema.safeParse({ ...action, listingId: "listing-1" }).success, false);
  assert.equal(alertActionSchema.safeParse({ ...action, id: " " }).success, false);
  const many = Array.from({ length: 5000 }, (_, index) => reminder(String(index)));
  assert.equal(applyAlertReads(many, "e6", [], { type: "markAllAlerts", viewerId: "e6" }).reads.length, 4096);
});

test("workspace profiles omit private read receipts and revoked viewers cannot see listing notifications", () => {
  const workspace = createSeed();
  const member = workspace.employees.find(person => person.id === "e6")!;
  Object.assign(member, { listingAlertReads: ["opaque"] });
  assert.ok(workspaceSchema.parse(workspace).employees.every(person => !("listingAlertReads" in person)));
  workspace.notifications = [reminder("yellow")];
  assert.equal(scopedWorkspace(workspace, "e6").notifications.length, 1);
  member.pageAccess = { onboarding: false };
  assert.deepEqual(scopedWorkspace(workspace, "e6").notifications, []);
});

test("marking one notification unread is idempotent and leaves every other notification unchanged", () => {
  const seed = createSeed();
  const allRead = apply(seed, "e1", { type: "readAll" });
  const changed = apply(allRead, "e1", unread("t1e1"));
  assert.deepEqual(scopedWorkspace(changed, "e1").notifications.filter(n => !n.read).map(n => n.id), ["t1e1"]);
  assert.deepEqual(scopedWorkspace(changed, "e3").notifications, scopedWorkspace(seed, "e3").notifications);
  assert.deepEqual(apply(changed, "e1", unread("t1e1")), changed);
  assert.deepEqual(apply(changed, "e1", { type: "readNotification", notificationId: "t1e1" }), allRead);
  assert.deepEqual(apply(changed, "e1", { type: "readAll" }), allRead);
});

test("only the authenticated recipient can mark a notification unread", () => {
  const state = apply(createSeed(), "e3", { type: "readAll" });
  for (const id of ["e1", "e2", "e4"]) {
    assert.throws(() => apply(state, id, unread("t1e3")), { status: 403 });
  }
  assert.throws(() => apply(state, "e1", { ...unread("t1e3"), demoActorId: "e3" }), { code: "INVALID_ACTOR" });
  assert.throws(() => apply(state, "e3", unread("missing")), { status: 404 });
  assert.ok(scopedWorkspace(state, "e3").notifications.every(n => n.read));
  for (const invalid of [unread(" "), { type: "unreadNotification" }, { ...unread("t1e3"), recipientId: "e1" }]) {
    assert.equal(commandSchema.safeParse(invalid).success, false);
  }
});

test("demo read and unread changes survive reload and switching viewers", async () => {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
  };
  const api = new MockCastleApi(createSeed(), storage);
  await api.execute({ type: "readAll" });
  await api.execute({ type: "readNotification", notificationId: "t1e3", demoActorId: "e3" });
  const restored = new MockCastleApi(createSeed(), storage);
  assert.equal((await restored.getWorkspace()).notifications.find(n => n.id === "t1e3")?.read, true);
  await assert.rejects(restored.execute(unread("t1e3")), { status: 403 });
  restored.setActor("e3");
  await restored.execute(unread("t1e3"));
  const saved = await api.getWorkspace();
  assert.equal(saved.notifications.find(n => n.id === "t1e3")?.read, false);
  assert.ok(saved.notifications.filter(n => n.recipientId === "e1").every(n => n.read));
});
