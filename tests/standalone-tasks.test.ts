import assert from "node:assert/strict";
import test from "node:test";
import { CastleError, commandSchema, workspaceSchema, type TaskInput } from "../src/lib/domain";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand as apply, scopedWorkspace as view } from "../src/lib/workspace";
import { memberTasks } from "../src/components/work/work-logic";
import { updateFeed } from "../src/components/work/update-data";

const input: TaskInput = {
  projectId: null, assigneeId: "e3", title: "Confirm arrival", description: "",
  priority: "High", status: "To Do", dueDate: "2030-05-31", effort: 2,
};
function empty() {
  const state = createSeed();
  state.projects = [];
  state.tasks = [];
  state.notifications = [];
  state.activity = [];
  state.employees.push({ ...state.employees[1], id: "m2", name: "Another manager", email: "m2@example.com" });
  return state;
}
const forbidden = (error: unknown) => error instanceof CastleError && error.status === 403;

test("tasks can start in a manual group without a project and only authorized people see them", () => {
  const start = empty();
  start.employees.find(person => person.id === "m2")!.pageAccess = { work: false };
  start.employees.find(person => person.id === "e4")!.pageAccess = { work: false };
  start.boards.tasks.groups = [{ id: "g1", name: "Random Task", color: "#9966ff" }];
  const state = apply(start, "e2", { type: "createTask", input, groupId: "g1", subtasks: ["Verify"] });
  const task = state.tasks[0];
  assert.equal(task.standaloneOwnerId, "e2");
  assert.equal(task.projectId, null);
  assert.equal(state.boards.tasks.membership[task.id], "g1");
  assert.equal(state.projects.length, 0);
  assert.equal(state.notifications[0].recipientId, "e3");
  assert.equal(state.notifications[0].taskId, task.id);
  assert.equal(state.activity[0].projectId, undefined);
  assert(workspaceSchema.safeParse(JSON.parse(JSON.stringify(state))).success);
  for (const actor of state.employees) {
    const allowed = !["e4", "m2"].includes(actor.id);
    const scope = view(state, actor.id);
    assert.equal(scope.tasks.length, Number(allowed));
    assert.equal(scope.activity.length, Number(allowed));
    assert.equal(!!scope.boards.tasks.membership[task.id], allowed);
    assert.equal(memberTasks(state.tasks, [], actor).length, Number(allowed));
    assert.equal(!!updateFeed(state, actor, "tasks", task.id), allowed);
  }
  assert.equal(commandSchema.safeParse({ type: "createTask", input: { ...input, standaloneOwnerId: "m2" } }).success, false);
  assert.throws(() => apply(start, "e4", { type: "createTask", input }), forbidden);
  assert.throws(() => apply(start, "e2", { type: "createTask", input: { ...input, projectId: "missing" } }), /Project could not be found/);
  assert.throws(() => apply(state, "m2", { type: "postUpdate", board: "tasks", rowId: task.id, body: "Private" }), forbidden);
  assert.throws(() => apply(state, "m2", { type: "duplicateRows", board: "tasks", ids: [task.id] }), forbidden);
  assert.throws(() => apply(state, "e4", { type: "updateTask", taskId: task.id, input: { assigneeId: "e4" } }), forbidden);
});

test("comments, checklist and reviews follow Tasks access with a fallback for a blocked owner", () => {
  for (const owner of ["e2", "e3"]) {
    let state = apply(empty(), owner, { type: "createTask", input, subtasks: ["Confirm dates"] });
    state.employees.find(person => person.id === "m2")!.pageAccess = { work: false };
    const taskId = state.tasks[0].id;
    state = apply(state, "e3", { type: "toggleSubtask", taskId, subtaskId: state.tasks[0].subtasks[0].id });
    assert(state.tasks[0].subtasks[0].done);
    state = apply(state, "e3", { type: "postUpdate", rowId: taskId, board: "tasks", body: "Ready @Another manager" });
    assert(!state.notifications.some(n => n.recipientId === "m2"));
    const updateId = state.tasks[0].comments[0].id;
    state = apply(state, "e1", { type: "toggleUpdateLike", board: "tasks", rowId: taskId, updateId });
    assert.deepEqual(state.tasks[0].comments[0].likedBy, ["e1"]);
    state = apply(state, "e3", { type: "submitTask", taskId, note: "Reviewed" });
    assert.equal(state.notifications[0].recipientId, owner);
    const approve = { type: "reviewTask", taskId, decision: "approve", feedback: "" } as const;
    assert.throws(() => apply(state, "m2", approve), forbidden);
    state = apply(state, "e4", approve);
    assert.equal(view(state, "e3").tasks[0].status, "Done");
  }
  const blocked = apply(empty(), "e2", { type: "createTask", input });
  for (const manager of blocked.employees.filter(person => person.role === "Manager")) {
    manager.pageAccess = { work: false };
  }
  const submitted = apply(blocked, "e3", { type: "submitTask", taskId: blocked.tasks[0].id, note: "Ready" });
  assert.equal(submitted.notifications[0].recipientId, "e1");
});

test("status rules, duplication, archiving, restoration and deletion work independently of projects", () => {
  const start = empty();
  start.boards.tasks.rules = [
    { id: "a", when: "In Progress", field: "person", value: "e4" },
    { id: "b", when: "In Progress", field: "date", value: "2" },
  ];
  let state = apply(start, "e2", { type: "createTask", input });
  const taskId = state.tasks[0].id;
  state = apply(state, "e2", { type: "updateTask", taskId, input: { status: "In Progress" } });
  assert.equal(state.tasks[0].assigneeId, "e4");
  assert.equal(view(state, "e3").tasks[0].assigneeId, "e4");
  assert.equal(view(state, "e4").notifications[0].taskId, taskId);
  state = apply(state, "e2", { type: "archiveRows", board: "tasks", ids: [taskId], archived: true });
  assert.equal(view(state, "e4").tasks[0].archived, true);
  assert.deepEqual(memberTasks(state.tasks, [], state.employees[3]), []);
  assert.equal(view(state, "e2").tasks[0].archived, true);
  state = apply(state, "e2", { type: "archiveRows", board: "tasks", ids: [taskId], archived: false });
  state = apply(state, "e1", { type: "duplicateRows", board: "tasks", ids: [taskId] });
  const copy = state.tasks[0];
  assert.equal(copy.standaloneOwnerId, "e1");
  assert.equal(copy.projectId, null);
  assert.deepEqual(apply(state, "e2", { type: "deleteTasks", ids: [taskId, copy.id] }).tasks, []);
  state = apply(state, "e2", { type: "deleteTasks", ids: [taskId] });
  assert.deepEqual(state.tasks.map(t => t.id), [copy.id]);
  assert(workspaceSchema.safeParse(state).success);
});

test("members with Tasks can move work between standalone and other projects", () => {
  let state = apply(createSeed(), "e2", { type: "createTask", input });
  const taskId = state.tasks[0].id;
  const move = (projectId: string | null) => ({ type: "updateTask" as const, taskId, input: { projectId } });
  state.employees[3].pageAccess = { work: false };
  assert.throws(() => apply(state, "e4", move("p1")), forbidden);
  state = apply(state, "e2", move("p2"));
  assert.equal(state.tasks[0].projectId, "p2");
  state = apply(state, "e3", move("p1"));
  assert.equal(state.tasks[0].standaloneOwnerId, undefined);
  assert.throws(() => apply(state, "e4", move(null)), forbidden);
  state = apply(state, "e3", move(null));
  assert.equal(state.tasks[0].standaloneOwnerId, "e3");
  state = apply(state, "e2", { type: "deleteProjects", ids: ["p1"], taskIds: ["t1","t2","t3"] });
  assert.equal(state.tasks[0].id, taskId);
  assert.equal(view(state, "e3").tasks[0].id, taskId);
});
