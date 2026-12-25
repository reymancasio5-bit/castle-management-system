import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type MistakeInput } from "../src/lib/domain";
import { applyCommand } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand, scopedWorkspace } from "../src/lib/workspace";

const input: MistakeInput = {
  memberId: "e3", dateFound: "2026-12-10",
  detail: "Missing statement.", severity: "Medium", status: "Open", repeat: false,
};

test("legacy snapshots start empty and mistake records round-trip independently of tasks", () => {
  const initial = workspaceSchema.parse({ ...createSeed(), projects: [], tasks: [], mistakes: undefined });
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
    ...input, team: "Data Operations Team", status: "Resolved", repeat: true, evidenceLink: "https://example.test/closure",
    id: record.id, createdAt: record.createdAt, updatedAt: updated.mistakes[0].updatedAt,
  });
  const removed = applyCommand(saved, { type: "deleteMistake", mistakeId: record.id }, "e3");
  assert.deepEqual(removed.mistakes, []);
  assert.deepEqual(removed.tasks, initial.tasks);
  assert.deepEqual(removed.activity, initial.activity);
  assert.throws(() => applyCommand(removed, { type: "deleteMistake", mistakeId: record.id }, "e3"), /not be found/);
});

test("employees and managers with Overview can manage mistakes across teams", () => {
  const other = { ...input, memberId: "e6" };
  for (const actor of ["e2", "e3"]) {
    const logged = applyCommand(createSeed(), { type: "createMistake", input: other }, actor);
    assert.deepEqual(scopedWorkspace(logged, actor).mistakes, logged.mistakes);
    const mistakeId = logged.mistakes[0].id;
    const changed = applyCommand(logged, { type: "updateMistake", mistakeId, input }, actor);
    assert.equal(changed.mistakes[0].memberId, input.memberId);
    assert.deepEqual(applyCommand(logged, { type: "deleteMistake", mistakeId }, actor).mistakes, []);
    logged.employees.find(person => person.id === actor)!.pageAccess = { dashboard: false };
    assert.deepEqual(scopedWorkspace(logged, actor).mistakes, []);
    assert.throws(() => applyCommand(logged, { type: "updateMistake", mistakeId, input }, actor), { status: 403 });
    assert.throws(() => applyCommand(logged, { type: "deleteMistake", mistakeId }, actor), { status: 403 });
  }
});

test("legacy mistakes keep their team through transfers and edits until reassigned", () => {
  const date = new Date().toISOString();
  const state = workspaceSchema.parse({ ...createSeed(), mistakes: [
    { ...input, projectId: "p1", id: "prior", createdAt: date, updatedAt: date },
  ] });
  assert.equal(state.mistakes[0].team, "Data Operations Team");
  assert(!("projectId" in state.mistakes[0]));
  state.employees[2].team = "Listing Onboarding Team";
  const updated = applyWorkspaceCommand(state, "e2", {
    type: "updateMistake", mistakeId: "prior", input: { ...input, status: "Resolved" },
  });
  assert.equal(updated.mistakes[0].team, "Data Operations Team");
  const reassigned = applyWorkspaceCommand(updated, "e1", {
    type: "updateMistake", mistakeId: "prior", input: { ...input, memberId: "e6" },
  });
  assert.equal(reassigned.mistakes[0].team, "Listing Onboarding Team");
  assert.deepEqual(scopedWorkspace(reassigned, "e2").mistakes, reassigned.mistakes);
});

test("mistake access follows the dashboard even without Projects or Tasks", () => {
  const seed = createSeed();
  seed.employees[1].pageAccess = { projects: false, work: false };
  seed.employees[2].pageAccess = { projects: false, work: false };
  const state = applyWorkspaceCommand(seed, "e2", { type: "createMistake", input });
  assert.deepEqual(scopedWorkspace(state, "e3").mistakes, state.mistakes);
  state.employees[2].pageAccess = { dashboard: false };
  assert.deepEqual(scopedWorkspace(state, "e3").mistakes, []);
  assert.throws(() => applyWorkspaceCommand(state, "e3", { type: "createMistake", input }), { status: 403 });
});

test("mistakes require a valid date, cause, severity, status and web links", () => {
  for (const invalid of [
    { dateFound: "2026-02-30" }, { detail: "  " }, { detail: "a".repeat(8001) },
    { severity: "Unknown" }, { status: "Done" }, { repeat: "Yes" },
    { team: "Another team" }, { projectId: "p1" }, { taskId: "t1" },
    { link: "javascript:alert(1)" }, { evidenceLink: "data:text/plain,test" },
  ]) {
    assert.equal(commandSchema.safeParse({ type: "createMistake", input: { ...input, ...invalid } }).success, false);
  }
});
