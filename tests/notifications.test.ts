import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema } from "../src/lib/domain";
import { MockCastleApi } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";

const unread = (notificationId: string) => ({ type: "unreadNotification" as const, notificationId });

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
