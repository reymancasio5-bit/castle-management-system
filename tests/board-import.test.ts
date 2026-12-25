import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type BoardImportCommand } from "../src/lib/domain";
import { links } from "../src/lib/file-links";
import { MockCastleApi } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";

function batch(shared = false): BoardImportCommand {
  return {
    type: "importBoard", id: crypto.randomUUID(), name: "房源", shared,
    columns: [
      { id: "name", name: "房源地址", type: "text", width: 300 },
      { id: "region", name: "城市", type: "text", width: 120 },
      { id: "review", name: "审核", type: "label", options: ["待确认", "完成"], colors: ["#ff8800", "#007733"], width: 120 },
      { id: "source", name: "链接", type: "link", width: 140 },
      { id: "notes", name: "备注", type: "long-text", width: 260 },
      { id: "date", name: "日期", type: "date", width: 140 },
      { id: "tags", name: "标签", type: "tags", width: 110 },
      { id: "done", name: "完成", type: "checkbox", width: 80 },
      { id: "number", name: "数量", type: "numbers", width: 90 },
      { id: "email", name: "邮箱", type: "email", width: 170 },
    ],
    groups: [{ id: "batch", name: "第一批", color: "#6540ab" }],
    rows: [
      { id: "first", groupId: "batch",
        cells: { name: "北京 🏡", region: "北京", review: "待确认", source: '["https://example.org","房源"]',
          notes: "第一条\n第二条", date: "2024-02-29", tags: '["甲","乙"]', done: "true", number: "-2.75", email: "a@example.org" },
        updates: [{ body: "已核对 @Joey" }, { body: "谢谢", parentIndex: 0 }] },
      { id: "second", cells: { name: "上海", review: "完成" } },
    ],
  };
}

test("each active role can import a complete board without creating work or notifications", () => {
  const seed = createSeed();
  for (const ownerId of ["e1", "e2", "e3"]) {
    const command = batch();
    const state = apply(seed, ownerId, command);
    const board = state.boards.standalone![0];
    assert.deepEqual({ type: command.type, ...board }, { ...command, shared: true, ownerId });
    assert.deepEqual(workspaceSchema.parse(JSON.parse(JSON.stringify(state))).boards.standalone, [board]);
    assert.deepEqual(state.boards.tasks, seed.boards.tasks);
    assert.deepEqual(state.boards.projects, seed.boards.projects);
    for (const field of ["tasks", "projects", "threads", "notifications", "activity", "employees"] as const) {
      assert.deepEqual(state[field], seed[field]);
    }
    assert.deepEqual(links(state), links(seed));
    assert.throws(() => apply(state, ownerId, command), { code: "DUPLICATE_IMPORT" });
    assert.equal(state.boards.standalone?.length, 1);
    assert.equal(seed.boards.standalone, undefined);
  }
});

test("existing boards can be managed by anyone with Board access until it is revoked", () => {
  const command = batch();
  const boardId = command.id;
  const legacy = apply(createSeed(), "e3", command);
  legacy.boards.standalone![0].shared = false;
  const state = workspaceSchema.parse(legacy);
  assert.equal(state.boards.standalone![0].shared, true);
  for (const actor of ["e1", "e2", "e3", "e4"]) {
    const next = apply(state, actor, { type: "renameBoard", boardId, name: "新列表" });
    assert.equal(scopedWorkspace(next, actor).boards.standalone?.[0].name, "新列表");
  }
  for (const actor of ["e2", "e4"]) {
    assert.equal(scopedWorkspace(state, actor).boards.standalone?.[0].id, boardId);
    const edit = { type: "editBoardItem" as const, boardId, rowId: "first", columnId: "name", value: "广州" };
    assert.equal(apply(state, actor, edit).boards.standalone![0].rows[0].cells.name, edit.value);
    state.employees.find(person => person.id === actor)!.pageAccess = { board: false };
    assert.throws(() => apply(state, actor, { type: "renameBoard", boardId, name: "拒绝" }), { status: 403 });
    assert.equal(scopedWorkspace(state, actor).boards.standalone, undefined);
    assert.throws(() => apply(state, actor, edit), { status: 403 });
    assert.throws(() => apply(state, actor, { type: "addBoardItem", boardId, name: "拒绝" }), { status: 403 });
  }
  state.employees[2].accessStatus = "deactivated";
  assert.throws(() => apply(state, "e3", batch()), { status: 401 });
  assert.throws(() => scopedWorkspace(state, "e3"), { status: 401 });
});

test("shared boards allow member edits and additions independently of boards with matching row IDs", () => {
  const shared = batch(true);
  const boardId = shared.id;
  const state = apply(apply(createSeed(), "e3", batch()), "e3", shared);
  const edit = { type: "editBoardItem" as const, boardId, rowId: "first", columnId: "region", value: "广州" };
  const edited = apply(state, "e4", edit);
  const next = apply(edited, "e2", { type: "addBoardItem", boardId, groupId: "batch", name: "深圳" });
  const board = scopedWorkspace(next, "e4").boards.standalone!.find(item => item.id === boardId)!;
  assert.equal(board.id, boardId);
  assert.equal(board.rows[0].cells.region, "广州");
  assert.equal(next.boards.standalone![0].rows[0].cells.region, "北京");
  assert.equal(board.rows[2].cells.name, "深圳");
  assert.equal(board.rows[2].groupId, "batch");
  assert.equal(apply(next, "e4", { ...edit, value: "" }).boards.standalone![1].rows[0].cells.region, undefined);
  const renamed = apply(next, "e4", { type: "renameBoard", boardId, name: "新列表" });
  assert.equal(renamed.boards.standalone![1].name, "新列表");
  assert.equal(renamed.boards.standalone![1].ownerId, "e3");
  assert.throws(() => apply(next, "e4", { type: "addBoardItem", boardId, groupId: "missing", name: "No" }), { status: 404 });
  assert.throws(() => apply(next, "e4", { ...edit, rowId: "absent" }), { status: 404 });
  assert.throws(() => apply(next, "e4", { ...edit, columnId: "absent" }), { status: 404 });
  assert.throws(() => apply(next, "e4", { ...edit, columnId: "date", value: "2024-02-31" }), { code: "INVALID_CELL" });
  assert.throws(() => apply(next, "e4", { ...edit, columnId: "name", value: "" }), { code: "INVALID_CELL" });
});

test("bad references, invalid types and malformed values reject the entire batch", () => {
  const seed = createSeed();
  const command = batch();
  const [first, second] = command.rows;
  for (const [id, value] of Object.entries({
    name: " ", source: '["javascript:alert(1)"]', review: "missing", done: "yes", date: "2025-02-29",
    number: "NaN", email: "bad", tags: '["valid",1]',
  })) {
    const invalid = { ...second, cells: { ...second.cells, [id]: value } };
    assert.throws(() => apply(seed, "e3", { ...command, rows: [first, invalid] }), { code: "INVALID_CELL" });
  }
  for (const field of [{ type: "files" }, { type: "people" }, { builtin: true }, { formula: "1" }]) {
    const columns = command.columns.map(c => c.id === "region" ? { ...c, ...field } : c);
    assert.throws(() => apply(seed, "e3", { ...command, columns }), { code: "INVALID_COLUMN" });
  }
  assert.throws(() => apply(seed, "e3", { ...command, columns: command.columns.slice(1) }), { code: "INVALID_COLUMN" });
  assert.throws(() => apply(seed, "e3", { ...command, groups: [] }), { status: 404 });
  assert.throws(() => apply(seed, "e3", { ...command, columns: command.columns.slice(0, 1) }), { code: "INVALID_COLUMN" });
  assert.equal(seed.boards.standalone, undefined);
});

test("server accepts only same-group, one-level subitems on the incoming board", () => {
  const command = batch();
  const [first, second] = command.rows;
  const child = {...second, groupId:first.groupId, parentId:first.id};
  const seed = createSeed();
  const ok = apply(seed,"e3",{...command,rows:[child,first]});
  assert.equal(ok.boards.standalone![0].rows[0].parentId,first.id);
  for (const rows of [
    [child], [first,{...second,parentId:first.id}], [first,{...child,parentId:second.id}],
    [child,{...first,parentId:second.id}], [first,child,{...child,id:"third",parentId:child.id}],
  ]) {
    assert.throws(() => apply(ok,"e3",{...command,id:crypto.randomUUID(),rows}),{code:"INVALID_PARENT"});
  }
  assert.equal(ok.boards.standalone!.length,1);
});

test("schema rejects unsafe keys, bad encodings, spoofed identity, duplicates and oversized imports", () => {
  const command = batch();
  const [first] = command.rows;
  for (const patch of [
    { ownerId: "e1" }, { demoActorId: "e1" }, { board: "tasks" }, { id: "bad" }, { rows: [] },
    { rows: [first, first] }, { columns: [...command.columns, command.columns[0]] },
    { groups: [...command.groups, ...command.groups] },
    { rows: [{ ...first, id: "__proto__" }] }, { rows: [{ ...first, cells: { name: "x", constructor: "x" } }] },
    { groups: [{ ...command.groups[0], color: "url(https://example.org)" }] },
    { rows: [{ ...first, updates: [{ body: "bad", parentIndex: -1 }] }] },
    { rows: [{ ...first, updates: [{ body: "bad", parentIndex: 0 }] }] },
    { rows: [{ ...first, updates: [{ body: "x" }, { body: "y", parentIndex: 0 }, { body: "z", parentIndex: 1 }] }] },
    { name: "bad\u0000" }, { name: "bad\ud800" },
    { rows: Array.from({ length: 24 }, (_, i) => ({ id: String(i), cells: { name: "中".repeat(32000) } })) },
  ]) assert.equal(commandSchema.safeParse({ ...command, ...patch }).success, false);
});

test("demo role switches and reloads show all workspace boards", async () => {
  const seed = createSeed();
  let saved: string | null = null;
  const storage = { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } };
  const api = new MockCastleApi(seed, storage);
  api.setActor("e3");
  const command = batch();
  await api.execute(command);
  api.setActor("e2");
  assert.equal((await api.getWorkspace()).boards.standalone?.[0].id, command.id);
  const visible = await api.execute(batch(true));
  assert.equal(visible.boards.standalone?.length, 2);
  const reopened = new MockCastleApi(seed, storage);
  reopened.setActor("e3");
  const next = await reopened.getWorkspace();
  assert.equal(next.boards.standalone?.length, 2);
  assert.deepEqual(next.boards.standalone![0].rows, command.rows);
});
