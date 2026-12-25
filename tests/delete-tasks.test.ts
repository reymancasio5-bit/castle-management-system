import assert from "node:assert/strict";
import test from "node:test";
import { CastleError, commandSchema, workspaceSchema, type Workspace } from "../src/lib/domain";
import { unlinkedFiles } from "../src/lib/file-links";
import { applyCommand } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand, scopedWorkspace } from "../src/lib/workspace";
import { packList } from "../src/lib/workspace-lists";

const remove = (...ids: string[]) => ({ type: "deleteTasks" as const, ids });
const status = (code: number) => (err: unknown) => err instanceof CastleError && err.status === code;

test("task deletion accepts only unique task IDs and uses the authenticated actor", () => {
  const seed = createSeed();
  for (const cmd of [remove(), remove("t1", "t1"), { ...remove("t1"), board: "projects" }]) {
    assert.equal(commandSchema.safeParse(cmd).success, false);
  }
  const result = applyWorkspaceCommand(seed, "e3", remove("t2"));
  assert.deepEqual(result.tasks.map(t => t.id), ["t1", "t3"]);
  assert(result.activity.some(entry => entry.actorId === "e3" && /deleted 1 task/i.test(entry.text)));
  assert.deepEqual(applyCommand(seed, remove("t2"), "e3").tasks, result.tasks);
  assert.throws(() => applyWorkspaceCommand(seed, "e3", { ...remove("t1"), demoActorId: "e1" }), status(400));
  seed.employees[2].pageAccess = { work: false };
  assert.throws(() => applyWorkspaceCommand(seed, "e3", remove("t1")), status(403));
  assert.throws(() => applyCommand(seed, remove("t1"), "e3"), status(403));
  assert.throws(() => applyWorkspaceCommand(seed, "e1", remove("p1")), status(404));
});

test("a manager can delete across projects but an archived or stale batch fails atomically", () => {
  const seed = createSeed();
  seed.tasks[2].projectId = "p2";
  seed.tasks[2].assigneeId = "e6";
  seed.tasks[1].archived = true;
  const original = structuredClone(seed);
  const mixed = applyWorkspaceCommand(seed, "e2", remove("t1", "t3"));
  assert.deepEqual(mixed.tasks.map(t => t.id), ["t2"]);
  assert.throws(() => applyWorkspaceCommand(seed, "e2", remove("t1", "missing")), status(404));
  assert.throws(() => applyWorkspaceCommand(seed, "e1", remove("t1", "t2")), status(409));
  assert.deepEqual(seed, original);
  const next = applyWorkspaceCommand(seed, "e2", remove("t1"));
  assert.deepEqual(next.tasks.map(t => t.id), ["t2", "t3"]);
  const visible = scopedWorkspace(next, "e3").tasks;
  assert.deepEqual(visible.map(t => t.id), ["t2", "t3"]);
  assert.deepEqual(visible[0].activity, []);
  seed.projects[0].archived = true;
  assert.throws(() => applyWorkspaceCommand(seed, "e1", remove("t1")), status(409));
});

function linkedTasks(): Workspace {
  const state = applyCommand(createSeed(), { type: "createThread", projectId: "p1", title: "Updates", body: "Keep this" });
  const { tasks, projects } = state.boards;
  const col = (id: string, type: string) => ({ id, type, name: id, width: 120 });
  tasks.columns.push(col("deps", "dependencies"), col("ordinary", "text"), col("notes", "text"));
  tasks.variants = { notes: [col("oldDeps", "dependencies")] };
  tasks.order = ["t2", "t3", "t1"];
  tasks.membership = { t1: "group1", t3: "group1" };
  tasks.cells = {
    t1: { ordinary: "Remove this" },
    t3: { deps: packList(["t1", "t2"]), oldDeps: "t2", ordinary: "t1" },
  };
  projects.columns.push(col("linked", "connect"), col("direct", "mirror"), col("indirect", "mirror"));
  projects.cells = { p1: {
    linked: packList(["t1", "t3"]), direct: packList(["t1", "status"]), indirect: packList(["linked", "name"]),
  } };
  return state;
}

test("bulk deletion cleans referenced rows, archived column variants and updates without removing projects", () => {
  const state = linkedTasks();
  const next = applyWorkspaceCommand(state, "e1", remove("t1", "t2"));
  assert.deepEqual(next.tasks, [state.tasks[2]]);
  assert.deepEqual(next.threads, state.threads);
  assert.deepEqual(next.projects.map(p => p.memberIds), state.projects.map(p => p.memberIds));
  assert.deepEqual(next.boards.tasks.cells, { t3: { ordinary: "t1" } });
  assert.deepEqual(next.boards.tasks.order, ["t3"]);
  assert.deepEqual(next.boards.tasks.membership, { t3: "group1" });
  assert.deepEqual(next.boards.projects.cells.p1, { linked: packList(["t3"]), indirect: packList(["linked", "name"]) });
  assert(next.notifications.every(n => n.taskId === "t3"));
  assert(next.activity.every(a => !a.taskId || a.taskId === "t3"));
  assert(next.activity.some(a => !a.taskId && a.projectId === "p1" && a.actorId === "e1" && /deleted 2 tasks/i.test(a.text)));
  assert.equal(workspaceSchema.safeParse(next).success, true);
  assert.deepEqual(applyCommand(state, remove("t1", "t2")).boards, next.boards);
});

test("only files with no other references are removed, including attachments on replies", () => {
  const seed = createSeed();
  const file = (key: string) => ({ key, name: key + ".txt" });
  const board = seed.boards.tasks;
  board.columns.push({ id: "docs", type: "files", name: "Files", width: 128 });
  board.cells = {
    t1: { docs: JSON.stringify([file("shared"), file("original")]) },
    t2: { docs: JSON.stringify([file("shared")]) },
  };
  seed.tasks[1].archived = true;
  const createdAt = seed.tasks[0].createdAt;
  seed.tasks[0].comments = [
    { id: "parent", authorId: "e1", body: "Update", createdAt },
    { id: "child", parentId: "parent", authorId: "e1", body: "Reply", createdAt,
      attachments: [{ id: "reply", name: "reply.bin", size: "10 bytes", downloadable: true, createdAt }] },
  ];
  const next = applyWorkspaceCommand(seed, "e1", remove("t1"));
  assert.deepEqual(unlinkedFiles(seed, next).sort(), ["original", "reply"]);
});
