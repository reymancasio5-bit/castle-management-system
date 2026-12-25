import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type Workspace } from "../src/lib/domain";
import { unlinkedFiles } from "../src/lib/file-links";
import { MockCastleApi } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { acceptVerifiedInvitation, applyWorkspaceCommand, scopedWorkspace } from "../src/lib/workspace";
import { packList } from "../src/lib/workspace-lists";

const remove = (ids: string[], taskIds: string[]) => ({ type: "deleteProjects" as const, ids, taskIds });

function splitProjects() {
  // A real move leaves activity and notifications for t3 in both projects.
  const state = applyWorkspaceCommand(createSeed(), "e1", {
    type: "updateTask", taskId: "t3", input: { projectId: "p2", assigneeId: "e6" },
  });
  state.tasks.find(item => item.id === "t2")!.archived = true;
  return state;
}

test("project deletion requires unique project IDs and an explicit task snapshot, even for an empty project", () => {
  for (const command of [
    remove([], []), remove(["p1", "p1"], []), remove(["p1"], ["t1", "t1"]),
    { type: "deleteProjects", ids: ["p2"] }, { ...remove(["p2"], []), force: true },
  ]) assert.equal(commandSchema.safeParse(command).success, false);
  const seed = createSeed();
  const next = applyWorkspaceCommand(seed, "e1", remove(["p2"], []));
  assert.deepEqual(next.projects, [seed.projects[0]]);
  assert.deepEqual(next.tasks, seed.tasks);
});

test("deletion across projects requires Projects and access to the linked tasks", () => {
  const state = splitProjects();
  state.projects[0].ownerId = "e1"; // e2 is a manager and a member, not the owner.
  const original = structuredClone(state);
  const selected = remove(["p1"], ["t2", "t1"]);
  for (const pageAccess of [{projects:false}, {work:false}]) {
    const blocked = structuredClone(state);
    blocked.employees[2].pageAccess = pageAccess;
    assert.throws(() => applyWorkspaceCommand(blocked, "e3", selected), { status: 403 });
  }
  assert.throws(() => applyWorkspaceCommand(state, "e3", { ...selected, demoActorId: "e1" }), { status: 400 });
  const all = applyWorkspaceCommand(state, "e3", remove(["p1", "p2"], ["t1", "t2", "t3"]));
  assert.deepEqual(all.projects, []);
  assert.deepEqual(all.tasks, []);
  assert.throws(() => applyWorkspaceCommand(state, "e2", remove(["p2"], [])), { status: 409, code: "STALE_PROJECT" });
  assert.deepEqual(state, original);
  const manager = scopedWorkspace(state, "e2");
  assert.deepEqual(manager.tasks.map(item => item.id), ["t1", "t2", "t3"]);
  const next = applyWorkspaceCommand(state, "e2", selected);
  assert.deepEqual(next.projects, [state.projects[1]]);
  assert.deepEqual(next.tasks.map(item => item.id), ["t3"]);
  const summary = next.activity.find(entry => !entry.projectId && entry.actorId === "e2");
  assert.equal(summary?.text, "Deleted 1 project.");
  for (const id of ["e1", "e2", "e3", "e6"]) {
    const visible = scopedWorkspace(next, id).activity.some(entry => entry.id === summary?.id);
    assert.equal(visible, id === "e1" || id === "e2");
  }
});

test("the entire batch rejects stale task sets, missing projects and archived projects before deleting", () => {
  const state = splitProjects();
  const original = structuredClone(state);
  const both = ["p1", "p2"];
  for (const command of [
    remove(both, ["t1", "t3"]), // an archived task was omitted
    remove(both, ["t1", "t2", "t3", "gone"]),
    remove(["p1"], ["t1", "t3"]), // same count, different task
    remove(["p1"], ["t1", "t2", "t3"]), // t3 moved out of p1 after confirmation
  ]) assert.throws(() => applyWorkspaceCommand(state, "e1", command), { status: 409, code: "STALE_PROJECT" });
  assert.throws(() => applyWorkspaceCommand(state, "e1", remove(["p1", "gone"], ["t1", "t2"])), { status: 404 });
  assert.deepEqual(state, original);
  const all = remove(both, ["t3", "t1", "t2"]);
  const next = applyWorkspaceCommand(state, "e1", all);
  assert.deepEqual(next.projects, []);
  assert.deepEqual(next.tasks, []);
  assert.deepEqual(next.employees, state.employees);
  state.projects[1].archived = true;
  assert.throws(() => applyWorkspaceCommand(state, "e1", all), { status: 409, code: "ARCHIVED" });
  assert.equal(state.projects.length, 2);
});

test("team mistake records remain visible after deleting every project and task", () => {
  const state = applyWorkspaceCommand(createSeed(), "e2", { type: "createMistake", input: {
    memberId: "e3", dateFound: "2030-01-02", detail: "Check file", severity: "Low", status: "Open", repeat: false,
  } });
  const next = applyWorkspaceCommand(state, "e1", remove(["p1", "p2"], ["t1", "t2", "t3"]));
  assert.equal(next.mistakes.length, 1);
  assert.deepEqual(next.mistakes, state.mistakes);
  assert.deepEqual(scopedWorkspace(next, "e2").mistakes, state.mistakes);
  assert.deepEqual(scopedWorkspace(next, "e3").mistakes, state.mistakes);
});

function relatedRecords(): Workspace {
  let state = splitProjects();
  for (const projectId of ["p1", "p2"]) {
    state = applyWorkspaceCommand(state, "e1", { type: "createThread", projectId, title: "Discussion", body: "@Reyman Casio notes" });
  }
  const createdAt = state.tasks[0].createdAt;
  state.invitations = (["Pending", "Revoked", "Accepted", "Pending"] as const).map((status, index) => ({
    id: "invite-" + index, projectId: index === 3 ? "p2" : "p1", email: "member" + index + "@castle.example",
    name: "Team member", role: "Employee", team: "Operations", status, createdAt,
  }));
  const attachment = (id: string) => ({ id, name: id + ".txt", downloadable: true, size: "1 byte", createdAt });
  const thread = state.threads.find(item => item.projectId === "p1")!;
  thread.attachments.push(attachment("discussion"));
  thread.comments.push({ id: "reply", authorId: "e2", body: "Check", createdAt, attachments: [attachment("reply")] });
  state.tasks[1].attachments.push(attachment("archived"));
  return state;
}

test("project history and discussions are removed without damaging moved tasks or workspace invitations", () => {
  const state = relatedRecords();
  const next = applyWorkspaceCommand(state, "e1", remove(["p1"], ["t1", "t2"]));
  assert.deepEqual(next.threads, state.threads.filter(item => item.projectId === "p2"));
  assert.deepEqual(next.notifications, state.notifications.filter(item => item.projectId !== "p1"));
  assert(next.activity.every(item => item.projectId !== "p1" && (!item.taskId || item.taskId === "t3")));
  assert.deepEqual(next.activity.filter(item => item.projectId === "p2"), state.activity.filter(item => item.projectId === "p2"));
  const moved = state.tasks.find(item => item.id === "t3")!;
  assert.deepEqual(next.tasks, [{ ...moved, activity: moved.activity.filter(item => item.projectId !== "p1") }]);
  assert.deepEqual(next.invitations.map(item => item.status), state.invitations.map(item => item.status));
  assert.deepEqual(next.invitations.map(item => item.projectId), [undefined, undefined, undefined, "p2"]);
  const joined = acceptVerifiedInvitation(next, "invite-0");
  const visible = scopedWorkspace(joined, joined.viewerId).projects;
  assert.deepEqual(visible, next.projects);
  assert(!visible.some(project => project.memberIds.includes(joined.viewerId)));
  assert.equal(workspaceSchema.safeParse(next).success, true);
});

test("demo deletion clears both boards and saved variants while preserving unrelated links and shared files", async () => {
  const state = relatedRecords();
  const { tasks, projects } = state.boards;
  const column = (id: string, type: string) => ({ id, name: id, type, width: 140 });
  const files = (...keys: string[]) => JSON.stringify(keys.map(key => ({ key, name: key + ".txt" })));
  for (const board of [tasks, projects]) {
    board.columns.push(column("related", "connect"), column("direct", "mirror"), column("via", "mirror"),
      column("deps", "dependencies"), column("notes", "text"), column("docs", "files"));
    board.variants = { notes: [column("oldLink", "connect"), column("oldMirror", "mirror"),
      column("oldDeps", "dependencies"), column("oldFiles", "files")] };
    board.groups = [{ id: "g", name: "Group", color: "#123456" }];
  }
  projects.order = ["p1", "p2"];
  projects.membership = { p1: "g", p2: "g" };
  projects.cells = {
    p1: { docs: files("private", "shared"), oldFiles: files("past") },
    p2: { deps: "p1", oldDeps: "p1", related: packList(["t1", "t3"]), direct: packList(["t2", "name"]),
      oldLink: "t1", oldMirror: packList(["t1", "name"]), notes: "p1", oldFiles: files("shared") },
  };
  tasks.order = ["t3", "t2", "t1"];
  tasks.membership = { t2: "g", t3: "g" };
  tasks.cells = {
    t1: { docs: files("task") }, t2: { notes: "Archived" },
    t3: { deps: "t1", oldDeps: "t2", related: packList(["p1", "p2"]), direct: packList(["p1", "name"]),
      oldLink: "p1", oldMirror: packList(["p1", "status"]), via: packList(["related", "name"]), notes: "p1" },
  };
  state.employees[2].pageAccess = { projects: false };
  const api = new MockCastleApi(state);
  const command = remove(["p1"], ["t1", "t2"]);
  api.setActor("e3");
  await assert.rejects(api.execute(command), { status: 403 });
  api.setActor("e2");
  await assert.rejects(api.execute(remove(["p1"], ["t1"])), { code: "STALE_PROJECT" });
  assert.deepEqual((await api.getWorkspace()).boards, state.boards);
  const next = await api.execute(command);
  assert.deepEqual(next.boards.projects.cells, { p2: { related: packList(["t3"]), notes: "p1", oldFiles: files("shared") } });
  assert.deepEqual(next.boards.tasks.cells, { t3: { related: packList(["p2"]), via: packList(["related", "name"]), notes: "p1" } });
  assert.deepEqual(next.boards.tasks.membership, { t3: "g" });
  assert.deepEqual(next.boards.tasks.order, ["t3"]);
  assert.deepEqual(next.boards.projects.membership, { p2: "g" });
  assert.deepEqual(next.boards.projects.order, ["p2"]);
  assert.deepEqual(unlinkedFiles(state, next).sort(), ["archived", "discussion", "past", "private", "reply", "task"]);
  assert.deepEqual((await api.getWorkspace()).boards, next.boards);
  assert.equal(workspaceSchema.safeParse(next).success, true);
});
