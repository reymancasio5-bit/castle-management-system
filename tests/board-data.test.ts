import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type ProjectInput, type TaskInput } from "../src/lib/domain";
import { applyCommand, MockCastleApi } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { visibleWork } from "../src/components/operations/metrics";

const column = { id: "cost", type: "numbers", name: "Cost", width: 150 };
const group = { id: "week", name: "This week", color: "#404adc" };
const taskInput: TaskInput = {
  title: "Check totals", description: "", dueDate: "2027-01-13", assigneeId: "e3",
  effort: 2, priority: "Medium", projectId: "p1", status: "To Do",
};
const projectInput: ProjectInput = {
  name: "Incoming", memberIds: ["e3"], ownerId: "e1", description: "", targetDate: "2027-01-01", color: "#00bb44",
};

test("old snapshots gain independent boards and custom cells survive reload, resize, reorder and rename", async () => {
  const seed = createSeed();
  const key = "castle.synthetic-workspace.v2";
  const storage = new Map([[key, JSON.stringify({ ...seed, boards: undefined })]]);
  const open = () => new MockCastleApi(seed, {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, value) => { storage.set(k, value); },
  });
  const api = open();
  const original = await api.getWorkspace();
  assert.deepEqual(original.tasks, seed.tasks);
  assert.deepEqual(original.boards, seed.boards);
  for (const board of ["tasks", "projects"] as const) {
    const rowId = board === "tasks" ? "t1" : "p1";
    const columns = original.boards[board].columns;
    await api.execute({ type: "setBoardColumns", board, columns: [...columns, column] });
    await api.execute({ type: "setBoardCell", board, rowId, columnId: "cost", value: "340" });
    await api.execute({ type: "setBoardColumns", board,
      columns: [columns[0], { ...column, name: "Budget", width: 210 }, ...columns.slice(1)] });
    const saved = (await open().getWorkspace()).boards[board];
    assert.equal(saved.cells[rowId].cost, "340");
    assert.equal(saved.columns[1].name, "Budget");
    assert.equal(saved.columns[1].width, 210);
    const deleted = await api.execute({ type: "setBoardColumns", board, columns });
    assert.equal(deleted.boards[board].cells[rowId].cost, undefined);
    assert.deepEqual(deleted.boards[board].columns, columns);
  }
});

test("built-ins, duplicate keys and restricted rows cannot bypass the task and project model", () => {
  const state = createSeed();
  const board = "tasks";
  const columns = state.boards.tasks.columns;
  assert.throws(() => applyCommand(state, { type: "setBoardColumns", board, columns: columns.slice(1) }), /built-in/);
  assert.throws(() => applyCommand(state, { type: "setBoardColumns", board, columns: [...columns, column, column] }), /Duplicate/);
  assert.throws(() => applyCommand(state, { type: "setBoardCell", board, rowId: "t1", columnId: "status", value: "Done" }), /built-in/);
  const configured = applyCommand(state, { type: "setBoardColumns", board, columns: [...columns, column] }, "e3");
  const cell = { type: "setBoardCell", board, rowId: "t1", columnId: "cost", value: "14" } as const;
  assert.equal(applyCommand(configured, cell, "e3").boards.tasks.cells.t1.cost, "14");
  assert.equal(applyCommand(configured, { ...cell, rowId: "t2" }, "e3").boards.tasks.cells.t2.cost, "14");
  configured.employees[2].pageAccess = { work: false };
  configured.employees[1].pageAccess = { projects: false };
  assert.throws(() => applyCommand(configured, cell, "e3"), { status: 403 });
  assert.throws(() => applyCommand(configured, { type: "archiveRows", board, ids: ["t1"], archived: true }, "e3"), { status: 403 });
  assert.throws(() => applyCommand(configured, { type: "duplicateRows", board: "projects", ids: ["p2"] }, "e2"), { status: 403 });
  assert.throws(() => applyCommand(configured, { type: "archiveRows", board: "projects", ids: ["p1", "p2"], archived: true }, "e2"), { status: 403 });
  assert.equal(configured.projects[0].archived, undefined);
  assert.equal(commandSchema.safeParse({ ...cell, rowId: "__proto__" }).success, false);
});

test("custom column copies keep settings and only copy editable cells to the same rows", () => {
  const seed = createSeed();
  const source = { ...column, type: "label", options: ["Ready"], colors: ["#00ab34"] };
  const duplicate = { type:"duplicateBoardColumn", columnId:source.id, name:"Second", copyValues:true } as const;
  for (const board of ["tasks", "projects"] as const) {
    const original = seed.boards[board];
    original.columns.splice(2, 0, source);
    const [first, second] = seed[board];
    original.cells[first.id] = { cost: "Ready" };
    original.cells[second.id] = { cost: "Ready" };
    const actor = board === "tasks" ? "e3" : "e2";
    const saved = applyCommand(seed, { ...duplicate, board }, actor).boards[board];
    const copy = saved.columns[3];
    assert.notEqual(copy.id, source.id);
    assert.deepEqual(copy, { ...source, id:copy.id, name:duplicate.name });
    assert.equal(saved.cells[first.id][copy.id], "Ready");
    assert.equal(saved.cells[second.id][copy.id], "Ready");
    assert.equal(saved.cells[first.id][source.id], "Ready");
    assert.equal(original.columns.length + 1, saved.columns.length);
    const empty = applyCommand(seed, { ...duplicate, board, copyValues:false }).boards[board];
    assert.deepEqual(empty.cells, original.cells);
    assert.throws(() => applyCommand(seed, { ...duplicate, board, columnId:"status" }), /custom columns/);
    assert.throws(() => applyCommand(seed, { ...duplicate, board, columnId:"missing" }), /Column/);
  }
  const projects = applyCommand(seed, { ...duplicate, board:"projects" }, "e3").boards.projects;
  assert.equal(projects.cells.p2[projects.columns[3].id], "Ready");
  const archived = applyCommand(seed, {type:"archiveRows",board:"projects",ids:["p1"],archived:true});
  const tasks = applyCommand(archived, { ...duplicate, board:"tasks" }).boards.tasks;
  assert.deepEqual(tasks.cells, seed.boards.tasks.cells);
});

test("copying file, vote and timer columns leaves their values empty", () => {
  for (const type of ["files","vote","time-tracking"]) {
    const seed = createSeed();
    seed.boards.tasks.columns.push({ ...column, type });
    seed.boards.tasks.cells.t1 = { cost: "history" };
    const saved = applyCommand(seed, {
      type:"duplicateBoardColumn", board:"tasks", columnId:column.id, name:"Copy", copyValues:true,
    });
    assert.equal(saved.boards.tasks.columns.at(-1)?.name, "Copy");
    assert.deepEqual(saved.boards.tasks.cells, seed.boards.tasks.cells);
  }
});

test("moving and removing groups preserves row order and contents", async () => {
  const api = new MockCastleApi(createSeed());
  const board = "tasks";
  await api.execute({ type: "setBoardGroups", board, groups: [group] });
  const created = await api.execute({ type: "createTask", groupId: group.id, input: taskInput });
  const id = created.tasks[0].id;
  assert.equal(created.boards.tasks.membership[id], group.id);
  const moved = await api.execute({ type: "moveBoardRows", board, groupId: group.id, ids: ["t3", "t2"], beforeId: "t1" });
  assert.deepEqual(moved.boards.tasks.order, [id, "t3", "t2", "t1"]);
  assert.deepEqual(moved.boards.tasks.membership, { [id]: "week", t3: "week", t2: "week" });
  const removed = await api.execute({ type: "setBoardGroups", board, groups: [] });
  assert.deepEqual(removed.boards.tasks.membership, {});
  assert.deepEqual(removed.boards.tasks.order, moved.boards.tasks.order);
  assert.deepEqual(removed.tasks, moved.tasks);
});

test("imports can initialize custom cells atomically without overriding authorization or built-ins", () => {
  const seed = createSeed();
  const taskConfig = applyCommand(seed, {type:"setBoardColumns",board:"tasks",columns:[...seed.boards.tasks.columns,column]});
  const configured = applyCommand(taskConfig, {type:"setBoardColumns",board:"projects",columns:[...seed.boards.projects.columns,column]});
  const project = applyCommand(configured, { type:"createProject",input:projectInput,cells:{cost:"180"} });
  assert.equal(project.boards.projects.cells[project.projects[0].id].cost, "180");
  const task = applyCommand(project, { type:"createTask",input:taskInput,cells:{cost:"25"} }, "e3");
  assert.equal(task.boards.tasks.cells[task.tasks[0].id].cost, "25");
  assert.throws(() => applyCommand(configured, { type:"createTask",input:taskInput,cells:{status:"Done"} }, "e3"), /built-in/);
  assert.throws(() => applyCommand(configured, { type:"createProject",input:projectInput,cells:{missing:"bad"} }), /Column/);
  assert.equal(configured.tasks.length, seed.tasks.length);
  assert.equal(configured.projects.length, seed.projects.length);
});

test("archives suppress projects and their child tasks in all roles until restored", () => {
  const seed = createSeed();
  const first = applyCommand(seed, {type:"archiveRows",board:"tasks",ids:["t1"],archived:true});
  const archived = applyCommand(first, {type:"archiveRows",board:"projects",ids:["p1"],archived:true});
  const restored = applyCommand(archived, {type:"archiveRows",board:"projects",ids:["p1"],archived:false});
  for (const person of seed.employees) {
    const hidden = visibleWork(archived,person,person.role);
    assert.ok(hidden.projects.every(p => p.id !== "p1"));
    assert.ok(hidden.tasks.every(t => t.projectId !== "p1"));
    assert.deepEqual(visibleWork(restored,person,person.role).tasks, visibleWork(first,person,person.role).tasks);
  }
  assert.equal(visibleWork(restored,seed.employees[0],"Administrator").tasks.length, seed.tasks.length - 1);
});

test("project lifecycle validates references and preserves archived tasks and history", async () => {
  const api = new MockCastleApi(createSeed());
  const board = "projects";
  api.setActor("e2");
  await api.execute({ type: "setBoardGroups", board, groups: [group] });
  api.setActor("e3");
  const created = await api.execute({type: "createProject", input: projectInput, groupId: group.id});
  const projectId = created.projects[0].id;
  assert.deepEqual(new Set(created.projects[0].memberIds), new Set(["e1", "e3"]));
  assert.equal(created.boards.projects.membership[projectId], "week");
  await assert.rejects(api.execute({type: "updateProject", projectId, input: {ownerId: "missing"}}), /Project member/);
  await assert.rejects(api.execute({type: "updateProject", projectId: "p1", input: {memberIds: []}}), /Reassign/);
  const updated = await api.execute({type: "updateProject", projectId, input: {name: "January", priority: "High"}});
  assert.equal(updated.projects[0].name, "January");
  const duplicate = await api.execute({type:"duplicateRows", board, ids:[projectId]});
  assert.equal(duplicate.projects[0].name, "January (copy)");
  assert.notEqual(duplicate.projects[0].id, projectId);
  assert.equal(duplicate.boards.projects.membership[duplicate.projects[0].id], "week");
  await api.execute({type:"archiveRows", board, ids:["p1"], archived:true});
  await assert.rejects(api.execute({type:"createTask",input:taskInput}), /Restore this project/);
  await assert.rejects(api.execute({type:"editSubtask",taskId:"t1",title:"Review"}), /Restore this project/);
  const restored = await api.execute({type:"archiveRows", board, ids:["p1"], archived:false});
  assert.match(restored.activity[0].text, /Restored/);
  assert.deepEqual(restored.tasks, created.tasks);
  assert.ok(workspaceSchema.safeParse(restored).success);
});

test("task copies have independent subtasks, cells and history, and archive preserves edits", async () => {
  const seed = createSeed();
  const board = "tasks";
  const taskId = "t1";
  const api = new MockCastleApi(seed);
  await api.execute({type:"setBoardColumns", board, columns:[...seed.boards.tasks.columns, column]});
  await api.execute({type:"setBoardCell",board,rowId:taskId,columnId:"cost",value:"20"});
  const added = await api.execute({type:"editSubtask",taskId,title:"Verify"});
  const subtaskId = added.tasks[0].subtasks.at(-1)!.id;
  await api.execute({type:"editSubtask",taskId,subtaskId,title:"Verify credit"});
  await api.execute({type:"toggleSubtask",taskId,subtaskId});
  const copied = await api.execute({type:"duplicateRows",board,ids:[taskId]});
  const copy = copied.tasks[0];
  assert.equal(copy.subtasks.at(-1)?.title, "Verify credit");
  assert.equal(copy.subtasks.at(-1)?.done, false);
  assert.notEqual(copy.subtasks.at(-1)?.id, subtaskId);
  assert.equal(copy.activity.length, 1);
  assert.equal(copied.boards.tasks.cells[copy.id].cost, "20");
  await api.execute({type:"archiveRows",board,ids:[taskId],archived:true});
  await assert.rejects(api.execute({type:"editSubtask",taskId,subtaskId}), /Restore this task/);
  await api.execute({type:"archiveRows",board,ids:[taskId],archived:false});
  const removed = await api.execute({type:"editSubtask",taskId,subtaskId});
  assert.equal(removed.tasks[1].subtasks.length, seed.tasks[0].subtasks.length);
  assert.deepEqual(removed.tasks[0], copy);
});

test("status rules validate targets, run only on transitions and respect assignment permissions", async () => {
  const api = new MockCastleApi(createSeed());
  const board = "tasks";
  const taskId = "t1";
  const rules = [
    {id:"a",when:"In Review",field:"priority",value:"High"},
    {id:"b",when:"In Review",field:"person",value:"e4"},
    {id:"c",when:"Done",field:"person",value:"e6"},
    {id:"d",when:"Done",field:"date",value:"0"},
  ] as const;
  await assert.rejects(api.execute({type:"setBoardRules",board,rules:[{...rules[2],value:"missing"}]}), /Employee/);
  await assert.rejects(api.execute({type:"setBoardRules",board,rules:[{...rules[3],value:"366"}]}), /days/);
  api.setActor("e3");
  await api.execute({type:"setBoardRules",board,rules:[...rules]});
  const submitted = await api.execute({type:"submitTask",taskId,note:"Ready"});
  assert.equal(submitted.tasks[0].priority, "High");
  assert.equal(submitted.tasks[0].assigneeId, "e4");
  const edit = await api.execute({type:"updateTask",taskId,input:{priority:"Low"}});
  assert.equal(edit.tasks[0].priority, "Low");
  api.setActor("e2");
  const approved = await api.execute({type:"reviewTask",taskId,decision:"approve",feedback:""});
  assert.equal(approved.tasks[0].assigneeId, "e6");
  assert.ok(approved.projects[0].memberIds.includes("e6"));
  assert.equal(approved.notifications[0].recipientId, "e6");
  assert.match(approved.tasks[0].activity[0].text, /Automation/);
  const instant = new Date(approved.tasks[0].completedAt!);
  assert.equal(new Date(approved.tasks[0].dueDate + "T12:00:00").toDateString(), instant.toDateString());
  await api.execute({type:"setBoardRules",board:"projects",rules:[...rules]});
  const listed = await api.execute({type:"updateProject",projectId:"p1",input:{status:"In Review"}});
  assert.equal(listed.projects[0].ownerId, "e4");
  assert.equal(listed.projects[0].priority, "High");
  assert.equal(listed.notifications[0].recipientId, "e4");
  assert.ok(workspaceSchema.safeParse(listed).success);
});

test("renaming a source column preserves formulas that reference it",()=>{
  const original=createSeed();
  const board="tasks";
  const formula={id:"calc",name:"Total",width:135,type:"formula",formula:"{Cost} * {Hours}"};
  const initial=applyCommand(original,{type:"setBoardColumns",board,columns:[...original.boards.tasks.columns,column,formula]});
  const columns=initial.boards.tasks.columns.map(c=>c.id==="cost"?{...c,name:"Hourly rate"}:c);
  const next=applyCommand(initial,{type:"setBoardColumns",board,columns});
  assert.equal(next.boards.tasks.columns.at(-1)?.formula,"{Hourly rate} * {Hours}");
});
