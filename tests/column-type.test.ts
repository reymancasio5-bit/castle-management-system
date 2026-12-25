import assert from "node:assert/strict";
import test from "node:test";
import { workspaceSchema, type Command, type Workspace } from "../src/lib/domain";
import { applyCommand } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand, scopedWorkspace } from "../src/lib/workspace";

const server = (state: Workspace, command: Command) => applyWorkspaceCommand(state, "e1", command);
const change = (columnId: string, to: Extract<Command, {type: "changeColumnType"}>["to"]) =>
  ({ type: "changeColumnType", board: "tasks", columnId, to } as const);

for (const [mode, apply] of [["demo", applyCommand], ["server", server]] as const) {
  test(mode + " preserves built-in deadlines and each type's edits across reloads", () => {
    const original = createSeed();
    const { columns } = original.boards.tasks;
    const index = columns.findIndex(c => c.id === "date");
    const text = apply(original, change("date", "text"));
    const board = text.boards.tasks;
    const replacement = board.columns[index];
    assert.equal(board.columns.length, columns.length);
    assert.equal(replacement.type, "text");
    assert.equal(replacement.name, "Due date");
    assert.notEqual(replacement.id, "date");
    assert.deepEqual(board.variants?.[replacement.id], [columns[index]]);
    assert.equal(board.cells.t1[replacement.id], original.tasks[0].dueDate);
    assert.deepEqual(text.boards.projects, original.boards.projects);
    assert.deepEqual(text.tasks, original.tasks);
    const edited = apply(text, {
      type: "setBoardCell", board: "tasks", rowId: "t1", columnId: replacement.id, value: "After checkout",
    });
    const rescheduled = apply(edited, {type:"updateTask", taskId:"t1", input:{dueDate:"2028-11-19"}});
    const restored = apply(workspaceSchema.parse(JSON.parse(JSON.stringify(rescheduled))), change(replacement.id, "date"));
    assert.deepEqual(restored.boards.tasks.columns, columns);
    assert.equal(restored.tasks[0].dueDate, "2028-11-19");
    const again = apply(restored, change("date", "text"));
    assert.equal(again.boards.tasks.cells.t1[again.boards.tasks.columns[index].id], "After checkout");
  });

  test(mode + " converts numeric text and recovers incompatible values on switching back", () => {
    const state = createSeed();
    state.boards.tasks.columns.push({id:"notes", type:"text", name:"Budget", width:160});
    state.boards.tasks.cells = {t1:{notes:"12.5"}, t2:{notes:"Undecided"}};
    const numbers = apply(state, change("notes", "numbers"));
    const column = numbers.boards.tasks.columns.at(-1)!;
    assert.equal(column.type, "numbers");
    assert.equal(numbers.boards.tasks.cells.t1[column.id], "12.5");
    assert.equal(numbers.boards.tasks.cells.t2?.[column.id] ?? "", "");
    assert.equal(scopedWorkspace(numbers,"e3").boards.tasks.cells.t2, undefined);
    const restored = apply(numbers, change(column.id, "text"));
    assert.equal(restored.boards.tasks.cells.t2.notes, "Undecided");
    assert.throws(() => apply(state, change("name", "numbers")), {code:"BUILTIN_COLUMN"});
    assert.throws(() => apply(state, change("missing", "text")), {code:"NOT_FOUND"});
  });
}

test("switching types never promotes plain text into a file, a vote, or a private reference", () => {
  for (const to of ["files", "people", "vote", "connect", "dependencies", "mirror"] as const) {
    const state = createSeed();
    state.boards.tasks.columns.push({id:"notes", type:"text", name:"Notes", width:170});
    const raw = to === "files" ? '[{"key":"private-file","name":"File"}]' :
      to === "dependencies" ? '["t2"]' : to === "mirror" ? '["p2","name"]' :
        to === "connect" ? '["p2"]' : '["e6"]';
    state.boards.tasks.cells.t1 = {notes:raw};
    const result = server(state, change("notes", to));
    const active = result.boards.tasks.columns.at(-1)!;
    assert.equal(active.type, to);
    assert.equal(result.boards.tasks.cells.t1?.[active.id] ?? "", "");
    assert.equal(scopedWorkspace(result, "e3").boards.tasks.cells.t1?.notes, undefined);
    assert.throws(() => server(result, {
      type:"setBoardColumns", board:"tasks", columns:[...result.boards.tasks.columns, state.boards.tasks.columns.at(-1)!],
    }), {code:"COLUMN_CONFLICT"});
  }
});

test("deleting a custom column removes all saved types but a converted built-in remains protected", () => {
  const state = createSeed();
  const original = state.boards.projects.columns.slice();
  state.boards.projects.columns.push({id:"estimate", type:"text", name:"Estimate", width:170});
  state.boards.projects.cells.p1 = {estimate:"8"};
  const custom = server(state, {type:"changeColumnType", board:"projects", columnId:"estimate", to:"numbers"});
  const removed = server(custom, {type:"setBoardColumns", board:"projects", columns:original});
  assert.deepEqual(removed.boards.projects.cells.p1 ?? {}, {});
  assert.deepEqual(removed.boards.projects.variants ?? {}, {});
  const timeline = server(removed, {type:"changeColumnType", board:"projects", columnId:"date", to:"timeline"});
  const active = timeline.boards.projects.columns.find(c => c.type === "timeline")!;
  const date = state.projects[0].targetDate;
  assert.equal(timeline.boards.projects.cells.p1[active.id], date + "/" + date);
  assert.throws(() => server(timeline, {
    type:"setBoardColumns", board:"projects", columns:timeline.boards.projects.columns.filter(c=>c.id!==active.id),
  }), {code:"BUILTIN_COLUMN"});
});

test("changing a connection to text cannot expose an inaccessible project or bypass scoped reads on restore", () => {
  const state = createSeed();
  state.employees[2].pageAccess = { projects: false };
  state.boards.tasks.columns.push({id:"linked", type:"connect", name:"Related", width:170});
  state.boards.tasks.cells.t1 = {linked:'["p1","p2"]'};
  const changed = server(state, change("linked", "text"));
  const visible = scopedWorkspace(changed, "e3").boards.tasks;
  assert.doesNotMatch(JSON.stringify(visible.cells), /p2|Listing Onboarding/);
  const restored = server(changed, change(changed.boards.tasks.columns.at(-1)!.id, "connect"));
  assert.equal(scopedWorkspace(restored, "e3").boards.tasks.cells.t1?.linked, undefined);
  assert.equal(scopedWorkspace(restored, "e1").boards.tasks.cells.t1.linked, '["p1","p2"]');
});
