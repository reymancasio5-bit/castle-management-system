import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, projectInputSchema, taskInputSchema, workspaceSchema, type Command } from "../src/lib/domain";
import { links, unlinkedFiles } from "../src/lib/file-links";
import { applyCommand } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";

const sheet = { name: "Budget", url: "https://docs.google.com/spreadsheets/d/example/edit#gid=2" };
const file = () => ({ id: crypto.randomUUID(), name: "Statement.xlsx", size: "42 bytes" });
const cell = { type: "setBoardCell", board: "tasks", rowId: "t1", columnId: "notes", value: "" } as const;
function withColumn(type = "doc") {
  const state = createSeed();
  state.boards.tasks.columns.push({ id: "notes", name: "Notes", type, width: 140 });
  return state;
}

test("cell attachments persist independently of plain text and only explicit removals affect them", () => {
  for (const type of ["doc", "long-text", "files"]) {
    const original = withColumn(type);
    const upload = file();
    const saved = apply(original, "e3", { ...cell, attachmentLinks: [sheet] }, [upload]);
    const visible = scopedWorkspace(workspaceSchema.parse(JSON.parse(JSON.stringify(saved))), "e2");
    const [binary, link] = visible.boards.tasks.cellAttachments!.t1.notes;
    assert.equal(binary.id, upload.id);
    assert.equal(binary.downloadable, true);
    assert.equal(link.url, sheet.url);
    assert.equal(link.downloadable, undefined);
    assert.deepEqual([...links(visible)], [upload.id]);
    const value = type === "files" ? "" : "語".repeat(32000);
    const changed = apply(saved, "e3", { ...cell, value });
    assert.equal(changed.boards.tasks.cells.t1.notes ?? "", value);
    assert.deepEqual(changed.boards.tasks.cellAttachments, saved.boards.tasks.cellAttachments);
    const another = apply(changed, "e3", { ...cell, value }, [file()]);
    const removed = apply(another, "e3", { ...cell, value, removeAttachmentIds: [binary.id, link.id] });
    assert.equal(removed.boards.tasks.cellAttachments!.t1.notes.length, 1);
    assert.deepEqual(unlinkedFiles(another, removed), [binary.id]);
    assert.throws(() => apply(removed, "e3", { ...cell, removeAttachmentIds: [binary.id] }), { code: "STALE_ATTACHMENTS" });
    assert.equal(original.boards.tasks.cellAttachments, undefined);
  }
});

test("changing type hides attachments and preserves them for restoration, copies and cleanup", () => {
  const upload = file();
  const saved = apply(withColumn(), "e3", { ...cell, value: "Reconcile" }, [upload]);
  const copy = apply(saved, "e1", { type: "duplicateRows", board: "tasks", ids: ["t1"] });
  const onlyCopy = apply(copy, "e1", { type: "deleteTasks", ids: ["t1"] });
  assert.deepEqual(unlinkedFiles(copy, onlyCopy), []);
  assert.equal(onlyCopy.boards.tasks.cellAttachments![onlyCopy.tasks[0].id].notes[0].id, upload.id);
  const changed = apply(onlyCopy, "e1", { type: "changeColumnType", board: "tasks", columnId: "notes", to: "text" });
  assert.deepEqual(unlinkedFiles(onlyCopy, changed), []);
  assert.equal(scopedWorkspace(changed, "e1").boards.tasks.cellAttachments, undefined);
  assert(!links(changed, { activeOnly: true }).has(upload.id));
  const restored = apply(changed, "e1", {
    type: "changeColumnType", board: "tasks", columnId: changed.boards.tasks.columns.at(-1)!.id, to: "doc",
  });
  assert(links(scopedWorkspace(restored, "e3")).has(upload.id));
  const removed = apply(changed, "e1", {
    type: "setBoardColumns", board: "tasks", columns: changed.boards.tasks.columns.slice(0, -1),
  });
  assert.deepEqual(unlinkedFiles(changed, removed), [upload.id]);
  assert.deepEqual(removed.boards.tasks.cellAttachments, {});
});

test("project references do not expose files without Projects access, and updates keep submission files distinct", () => {
  const seed = withColumn();
  const [projectFile, taskFile, submission, doc] = [file(), file(), file(), file()];
  let state = apply(seed, "e1", { type: "createProject", input: projectInputSchema.parse(seed.projects[0]) }, [projectFile]);
  const projectId = state.projects[0].id;
  state = apply(state, "e1", { type: "updateProject", projectId, input: {}, attachmentLinks: [sheet] });
  state = apply(state, "e1", { type: "createTask", input: { ...taskInputSchema.parse(seed.tasks[0]), projectId } }, [taskFile]);
  const taskId = state.tasks[0].id;
  state = apply(state, "e1", { type: "updateTask", taskId, input: { effort: 2 } });
  state = apply(state, "e3", { ...cell, rowId: taskId }, [doc]);
  state = apply(state, "e3", { type: "submitTask", taskId, note: "For review", attachmentLinks: [sheet] }, [submission]);
  assert.equal(state.tasks[0].itemAttachments?.[0].id, taskFile.id);
  assert.deepEqual(state.tasks[0].attachments, []);
  assert.equal(state.tasks[0].submissions[0].attachments?.[1].url, sheet.url);
  assert.equal(state.projects[0].itemAttachments?.[1].url, sheet.url);
  state.employees[2].pageAccess = { projects: false };
  const restricted = scopedWorkspace(state, "e3");
  assert.equal(restricted.projects.find(item => item.id === projectId)!.itemAttachments, undefined);
  assert.deepEqual(links(restricted), new Set([taskFile.id, submission.id, doc.id]));
  state.employees[2].pageAccess.work = false;
  assert.deepEqual(links(scopedWorkspace(state, "e3")), new Set());
  assert.throws(() => apply(state, "e3", { ...cell, rowId: taskId }, [file()]), { status: 403 });
  const removed = apply(state, "e1", { type: "deleteProjects", ids: [projectId], taskIds: [taskId] });
  assert.deepEqual(new Set(unlinkedFiles(state, removed)), new Set([projectFile.id, taskFile.id, submission.id, doc.id]));
});

test("mistake files follow Overview permissions and survive unrelated edits", () => {
  const input = { memberId: "e3", dateFound: "2026-01-03", detail: "Check totals", severity: "Low",
    status: "Open", repeat: false } as const;
  const upload = file();
  const created = apply(createSeed(), "e1", { type: "createMistake", input, attachmentLinks: [sheet] }, [upload]);
  const mistakeId = created.mistakes[0].id;
  const changed = apply(created, "e1", { type: "updateMistake", mistakeId, input: { ...input, status: "Resolved" } });
  assert.deepEqual(changed.mistakes[0].itemAttachments, created.mistakes[0].itemAttachments);
  changed.employees[2].pageAccess = { dashboard: false };
  assert(!links(scopedWorkspace(changed, "e3")).has(upload.id));
  assert.deepEqual(unlinkedFiles(changed, apply(changed, "e1", { type: "deleteMistake", mistakeId })), [upload.id]);
});

test("demo and server posts can mix uploaded files with links on updates and replies", () => {
  const post = { type: "postUpdate", board: "projects", rowId: "p1", body: "See budget", attachmentLinks: [sheet] } satisfies Command;
  const demoFile = { ...file(), createdAt: new Date().toISOString(), downloadable: true };
  const demo = applyCommand(createSeed(), { ...post, demoFiles: [demoFile] });
  const thread = demo.threads[0];
  assert.deepEqual(thread.attachments[0], demoFile);
  assert.equal(thread.attachments[1].url, sheet.url);
  const replyFile = file();
  const next = apply(demo, "e1", { ...post, parentId: thread.id }, [replyFile]);
  assert.equal(next.threads[0].comments[0].attachments?.[1].url, sheet.url);
  assert.deepEqual(links(next), new Set([demoFile.id, replyFile.id]));
});

test("attachment commands reject forged file metadata, unsafe links and unsupported columns", () => {
  const forged = { ...file(), createdAt: new Date().toISOString(), downloadable: true };
  assert.throws(() => apply(withColumn(), "e1", { ...cell, demoFiles: [forged] }), { code: "DEMO_ONLY" });
  assert.throws(() => apply(withColumn("text"), "e1", cell, [file()]), { code: "INVALID_COLUMN" });
  assert.throws(() => apply(withColumn(), "e1", { ...cell, attachments: [forged] } as Command), { status: 400 });
  assert(!commandSchema.safeParse({ ...cell, attachmentLinks: [{ ...sheet, ...forged }] }).success);
  for (const url of ["javascript:alert(1)", "//example.com", "file:///path", "https://user:password@example.com", "http:bad"]) {
    assert(!commandSchema.safeParse({ ...cell, attachmentLinks: [{ name: "Document", url }] }).success);
  }
});

test("standalone items and subitems own separate attachments through edits, copies and archives", () => {
  const boardId = crypto.randomUUID();
  const board = { type: "changeBoard", boardId } as const;
  const save = { kind: "saveItem", name: "Parent", cells: {} } as const;
  const [parentFile, childFile] = [file(), file()];
  const empty = apply(createSeed(), "e3", { type: "createBoard", id: boardId, name: "Work", shared: true });
  const created = apply(empty, "e3", { ...board, action: save, attachmentLinks: [sheet] }, [parentFile]);
  const parentId = created.boards.standalone![0].rows[0].id;
  const child = { ...save, parentId, name: "Child" };
  const demoFile = { ...childFile, createdAt: new Date().toISOString(), downloadable: true };
  const state = workspaceSchema.parse(applyCommand(created, { ...board, action: child, demoFiles: [demoFile] }));
  const [parent, subitem] = state.boards.standalone![0].rows;
  assert.equal(parent.itemAttachments?.[1].url, sheet.url);
  assert.deepEqual(subitem.itemAttachments, [demoFile]);
  assert.deepEqual(links(state), new Set([parentFile.id, childFile.id]));

  const edit = { ...board, action: { ...child, rowId: subitem.id } };
  const detach = { ...edit, removeAttachmentIds: [childFile.id] };
  assert.throws(() => apply(state, "e3", { ...detach, revision: 0 }), { code: "STALE_BOARD" });
  assert.throws(() => apply(state, "e3", { ...edit, removeAttachmentIds: [parentFile.id] }), { code: "STALE_ATTACHMENTS" });
  assert.throws(() => apply(state, "e3", { ...edit, demoFiles: [demoFile] }), { code: "DEMO_ONLY" });
  const archive = { ...board, action: { kind: "archiveItems" as const, rowIds: [parentId] } };
  assert(!commandSchema.safeParse({ ...archive, attachmentLinks: [sheet] }).success);
  const archived = apply(state, "e3", archive);
  assert.deepEqual(unlinkedFiles(state, archived), []);
  assert.equal(links(archived, { activeOnly: true }).size, 0);
  assert.throws(() => apply(archived, "e3", edit, [file()]), { code: "ARCHIVED" });
  state.employees[3].pageAccess = { board: false };
  assert.equal(links(scopedWorkspace(state, "e4")).size, 0);
  assert.throws(() => apply(state, "e4", edit, [file()]), { status: 403 });

  const copied = apply(state, "e3", { ...board, action: { kind: "duplicateItems", rowIds: [parentId] } });
  const detached = apply(copied, "e3", detach);
  assert.deepEqual(unlinkedFiles(copied, detached), []);
  const copyId = detached.boards.standalone![0].rows[2].id;
  const deleted = apply(detached, "e3", { ...board, action: { kind: "deleteItems", rowIds: [copyId] } });
  assert.deepEqual(unlinkedFiles(detached, deleted), [childFile.id]);
  const removed = apply(deleted, "e3", { ...board, action: { kind: "deleteBoard" } });
  assert.deepEqual(unlinkedFiles(deleted, removed), [parentFile.id]);
});
