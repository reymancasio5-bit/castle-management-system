import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, hasMention, workspaceSchema, type Command, type Workspace } from "../src/lib/domain";
import { applyCommand } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand, scopedWorkspace } from "../src/lib/workspace";

const task = { board: "tasks", rowId: "t1" } as const;
const project = { board: "projects", rowId: "p1" } as const;
const demo = (state: Workspace, actor: string, command: Command) => applyCommand(state, command, actor);

test("notifications and the mention filter match only complete names including punctuation", () => {
  const joey = createSeed().employees[2];
  assert.equal(hasMention("Try support@joey.example or @Joeyson", joey), false);
  assert.equal(hasMention("Try @Joeyson and @JOEY!", joey), true);
  assert.equal(hasMention("Hi (@Joey), please check", joey), true);
});

for (const [mode, apply] of [["demo", demo], ["server", applyWorkspaceCommand]] as const) {
  test(mode + " task updates keep replies on the same task and attribute mentions and activity", () => {
    const original = createSeed();
    original.employees.find(person => person.name === "Julia")!.pageAccess = {work:false};
    const posted = apply(original, "e2", { type: "postUpdate", ...task, body: "   @Joey please check. @Ahl @Julia   " });
    const root = posted.tasks[0].comments[0];
    assert.equal(root.body, "@Joey please check. @Ahl @Julia");
    assert.equal(root.authorId, "e2");
    assert.deepEqual(root.seenBy, ["e2"]);
    assert.equal(root.parentId, undefined);
    assert.deepEqual(posted.notifications.filter(n => n.kind === "Mention").map(n => n.recipientId).sort(), ["e3","e4"]);
    assert.equal(posted.notifications[0].taskId, task.rowId);
    assert.equal(original.tasks[0].comments.length, 0);
    const reply = { type: "postUpdate", ...task, parentId: root.id, body: "@Reyman Casio checked!" } as const;
    const replied = apply(posted, "e3", reply);
    assert.equal(replied.tasks[0].comments[1].parentId, root.id);
    assert.equal(replied.tasks[0].comments[1].authorId, "e3");
    assert.equal(replied.tasks[0].activity[0].actorId, "e3");
    assert.equal(replied.notifications[0].recipientId, "e2");
    assert.throws(() => apply(replied, "e2", { ...reply, rowId: "t2" }), { status: 404 });
    assert.throws(() => apply(replied, "e2", { ...reply, parentId: replied.tasks[0].comments[1].id }), { status: 404 });
  });

  test(mode + " project posts and traditional discussion subjects share one thread history", () => {
    const legacy = apply(createSeed(), "e2", { type: "createThread", projectId: "p1", title: "Weekly review", body: "Ready?" });
    const original = legacy.threads[0];
    const replied = apply(legacy, "e3", { type: "postUpdate", ...project, parentId: original.id, body: "Yes" });
    assert.equal(replied.threads[0].title, "Weekly review");
    assert.equal(replied.threads[0].inlineUpdate, undefined);
    assert.equal(replied.threads[0].comments[0].authorId, "e3");
    const post = { type: "postUpdate", ...project, body: "@Ahl\nreview the plans " + "📋".repeat(100) } as const;
    const next = apply(replied, "e3", post);
    const thread = next.threads[0];
    assert.equal(thread.inlineUpdate, true);
    assert.deepEqual(thread.seenBy, ["e3"]);
    assert.match(thread.title, /^@Ahl review the plans /);
    assert.ok(thread.title.length <= 180);
    assert.equal(thread.body, post.body);
    assert.equal(next.notifications[0].recipientId, "e4");
    assert.equal(next.threads[1].id, original.id);
    assert.throws(() => apply(next, "e1", { ...post, rowId: "p2", parentId: thread.id }), { status: 404 });
    const saved = apply(next, "e4", { type: "replyThread", threadId: thread.id, body: "Reviewed" });
    assert.equal(saved.threads[0].comments[0].body, "Reviewed");
    assert.ok(workspaceSchema.safeParse(saved).success);
  });

  for (const target of [task, project]) {
    test(mode + " " + target.board + " likes toggle per viewer and read receipts are idempotent and atomic", () => {
      const root = (s: Workspace) => target.board === "tasks" ? s.tasks[0].comments[0] : s.threads[0];
      const state = apply(createSeed(), "e2", { type: "postUpdate", ...target, body: "Question" });
      const updateId = root(state).id;
      const seen = { type: "seeUpdates", ...target, updateIds: [updateId, updateId] } as const;
      assert.throws(() => apply(state, "e3", { ...seen, updateIds: [updateId, "missing"] }), { status: 404 });
      assert.deepEqual(root(state).seenBy, ["e2"]);
      let next = apply(state, "e3", { ...seen, updateIds: [...seen.updateIds] });
      next = apply(next, "e3", { ...seen, updateIds: [updateId] });
      assert.deepEqual(root(next).seenBy, ["e2", "e3"]);
      const like = { type: "toggleUpdateLike", ...target, updateId } as const;
      next = apply(apply(next, "e3", like), "e1", like);
      assert.deepEqual(root(next).likedBy, ["e3", "e1"]);
      next = apply(next, "e3", like);
      assert.deepEqual(root(next).likedBy, ["e1"]);
      assert.deepEqual(next.activity, state.activity);
      assert.deepEqual(next.notifications, state.notifications);
      const unauthorized = target.board === "tasks" ? "e4" : "e6";
      state.employees.find(person => person.id === unauthorized)!.pageAccess =
        target.board === "tasks" ? {work:false} : {projects:false};
      assert.throws(() => apply(state, unauthorized, like), { status: 403 });
      assert.throws(() => apply(state, unauthorized, { ...seen, updateIds: [updateId] }), { status: 403 });
      assert.throws(() => apply(state, unauthorized, { type: "postUpdate", ...target, body: "Test" }), { status: 403 });
      const archived = apply(state, "e1", { type: "archiveRows", board: "projects", ids: ["p1"], archived: true });
      assert.throws(() => apply(archived, "e1", like), { status: 409 });
    });
  }
}

test("only the demo may supply file metadata and an acting identity", () => {
  const state = createSeed();
  const file = { id: "file", name: "plan.pdf", size: "5 KB", createdAt: new Date().toISOString(), downloadable: true };
  const post = { type: "postUpdate", ...task, body: "See attached" } as const;
  const updated = applyCommand(state, { ...post, demoActorId: "e3", demoFiles: [file] });
  const comment = workspaceSchema.parse(JSON.parse(JSON.stringify(updated))).tasks[0].comments[0];
  assert.equal(comment.authorId, "e3");
  assert.deepEqual(comment.attachments, [file]);
  assert.throws(() => applyWorkspaceCommand(state, "e3", { ...post, demoFiles: [file] }), { status: 400 });
  assert.throws(() => applyWorkspaceCommand(state, "e3", { ...post, demoActorId: "e1" }), { status: 400 });
  for (const invalid of [{ authorId: "e1" }, { seenBy: ["e1"] }, { attachments: [file] }, { demoFiles: Array(21).fill(file) }, { body: "  " }]) {
    assert.equal(commandSchema.safeParse({ ...post, ...invalid }).success, false);
  }
});

test("legacy updates retain their original fields and receipt data respects the team directory", () => {
  const state = createSeed();
  const old = { id: "old", authorId: "e2", body: "Earlier comment", createdAt: state.tasks[0].createdAt };
  state.tasks[0].comments.push(old);
  assert.deepEqual(workspaceSchema.parse(state).tasks[0].comments[0], old);
  const next = applyWorkspaceCommand(state, "e3", { type: "postUpdate", ...task, parentId: old.id, body: "Thanks" });
  next.tasks[0].comments[0].seenBy = ["e2", "e6", "unknown"];
  next.tasks[0].comments[0].likedBy = ["e6", "unknown"];
  const visible = scopedWorkspace(next, "e3").tasks[0].comments;
  assert.deepEqual(visible[0].seenBy, ["e2", "e6"]);
  assert.deepEqual(visible[0].likedBy, ["e6"]);
  assert.equal(visible[1].parentId, old.id);
  assert.deepEqual(next.tasks[0].comments[0].likedBy, ["e6", "unknown"]);
});
