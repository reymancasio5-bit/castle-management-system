import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type MistakeInput } from "../src/lib/domain";
import { applyCommand } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";

const input: MistakeInput = {
  projectId: "p1", memberId: "e3", dateFound: "2026-12-10",
  detail: "Missing statement.", severity: "Medium", status: "Open", repeat: false,
};

test("legacy snapshots start empty and mistake records round-trip independently of tasks", () => {
  const initial = workspaceSchema.parse({ ...createSeed(), mistakes: undefined });
  assert.deepEqual(initial.mistakes, []);
  const logged = applyCommand(initial, {
    type: "createMistake", input: { ...input, link: "http://example.test/report" },
  }, "e3");
  const record = logged.mistakes[0];
  const updated = applyCommand(logged, {
    type: "updateMistake", mistakeId: record.id,
    input: { ...input, status: "Resolved", repeat: true, evidenceLink: "https://example.test/closure" },
  }, "e2");
  const saved = workspaceSchema.parse(JSON.parse(JSON.stringify(updated)));
  assert.equal(saved.mistakes.length, 1);
  assert.deepEqual(saved.mistakes[0], {
    ...input, status: "Resolved", repeat: true, evidenceLink: "https://example.test/closure",
    id: record.id, createdAt: record.createdAt, updatedAt: updated.mistakes[0].updatedAt,
  });
  const removed = applyCommand(saved, { type: "deleteMistake", mistakeId: record.id }, "e3");
  assert.deepEqual(removed.mistakes, []);
  assert.deepEqual(removed.tasks, initial.tasks);
  assert.deepEqual(removed.activity, initial.activity);
  assert.throws(() => applyCommand(removed, { type: "deleteMistake", mistakeId: record.id }, "e3"), /not be found/);
});

test("employees cannot take, reassign or remove another member's mistake", () => {
  const initial = createSeed();
  const other = { ...input, memberId: "e4" };
  assert.throws(() => applyCommand(initial, { type: "createMistake", input: other }, "e3"), /cannot make/);
  const logged = applyCommand(initial, { type: "createMistake", input }, "e2");
  const mistakeId = logged.mistakes[0].id;
  for (const actor of ["e3", "e4"]) {
    assert.throws(() => applyCommand(logged, { type: "updateMistake", mistakeId, input: other }, actor), /cannot make/);
  }
  assert.throws(() => applyCommand(logged, { type: "deleteMistake", mistakeId }, "e4"), /cannot make/);
});

test("managers need access to both projects and cannot assign a nonmember", () => {
  const other = { ...input, memberId: "e6", projectId: "p2" };
  const logged = applyCommand(createSeed(), { type: "createMistake", input: other }, "e6");
  const mistakeId = logged.mistakes[0].id;
  assert.throws(() => applyCommand(logged, { type: "updateMistake", mistakeId, input }, "e2"), /cannot make/);
  assert.throws(() => applyCommand(logged, { type: "deleteMistake", mistakeId }, "e2"), /cannot make/);
  assert.throws(() => applyCommand(logged, { type: "createMistake", input: { ...input, memberId: "e6" } }, "e2"), /cannot make/);
  const own = applyCommand(logged, { type: "createMistake", input }, "e2");
  assert.throws(() => applyCommand(own, {
    type: "updateMistake", mistakeId: own.mistakes[0].id, input: other,
  }, "e2"), /cannot make/);
  own.projects[0].archived = true;
  assert.throws(() => applyCommand(own, { type: "deleteMistake", mistakeId: own.mistakes[0].id }, "e2"), /Restore/);
});

test("mistakes require a valid date, cause, severity, status and web links", () => {
  for (const invalid of [
    { dateFound: "2026-02-30" }, { detail: "  " }, { detail: "a".repeat(8001) },
    { severity: "Unknown" }, { status: "Done" }, { repeat: "Yes" },
    { link: "javascript:alert(1)" }, { evidenceLink: "data:text/plain,test" },
  ]) {
    assert.equal(commandSchema.safeParse({ type: "createMistake", input: { ...input, ...invalid } }).success, false);
  }
});
