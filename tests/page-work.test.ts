import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { commandSchema, workspaceSchema, type BoardImportCommand, type Command, type Workspace } from "../src/lib/domain";
import { createSeed } from "../src/lib/seed";
import { applyCommand } from "../src/lib/mock-api";
import { applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";
import type { PageAccess } from "../src/lib/page-access";

const denied = { status:403, code:"FORBIDDEN" };

function member(data:Workspace, id:string) {
  return data.employees.find(p => p.id === id)!;
}

function access(data:Workspace, id:string, pageAccess:PageAccess) {
  return apply(data, "e1", {type:"setPageAccess", employeeId:id, revision:member(data, id).accessRevision ?? 0, pageAccess});
}

function board(name:string, shared:boolean):BoardImportCommand {
  return {
    type:"importBoard", id:randomUUID(), name, shared, columns:[{id:"name", name:"Title", type:"text", width:180}],
    groups:[], rows:[{id:"row", cells:{name:"花园"}}],
  };
}

test("task grants cover all tasks, but cannot grant administrative rights, private projects or project updates", () => {
  let state = apply(createSeed(), "e1", { type:"updateTask", taskId:"t2", input:{projectId:"p2", assigneeId:"e6"} });
  state = apply(state, "e1", {type:"createThread", projectId:"p2", title:"Staff", body:"Internal"});
  state = access(state, "e3", {work:true, projects:false});
  const snapshot = scopedWorkspace(state, "e3");
  assert.equal(snapshot.tasks.length, 3);
  assert.equal(snapshot.employees.length, state.employees.length);
  assert.deepEqual(snapshot.threads, []);
  assert(!snapshot.activity.some(a => a.text.includes("Internal")));
  assert(snapshot.projects.every(p => p.description === "" && !p.createdAt));
  state = apply(state, "e3", {type:"updateTask", taskId:"t2", input:{status:"Done", assigneeId:"e7"}});
  assert.equal(state.tasks.find(t => t.id === "t2")!.status, "Done");
  state = apply(state, "e3", {type:"deleteTasks", ids:["t2"]});
  assert(!state.tasks.some(t => t.id === "t2"));
  assert.equal(member(state, "e3").role, "Employee");
  for (const command of [
    {type:"updateSettings", input:{organization:"Unexpected"}},
    {type:"setPageAccess", employeeId:"e4", revision:0, pageAccess:{work:true}},
    {type:"updateProject", projectId:"p1", input:{name:"Test"}},
    {type:"postUpdate", board:"projects", rowId:"p1", body:"Update"},
    {type:"replyThread", threadId:state.threads[0].id, body:"Reply"},
  ] satisfies Command[]) assert.throws(() => apply(state, "e3", command), denied);
});

test("revoked page data and commands, including indirect operations, stay inaccessible after a role change", () => {
  let state = apply(createSeed(), "e1", board("Shared", true));
  state = apply(state, "e1", {type:"createThread", projectId:"p1", title:"Internal", body:"Staff"});
  state.boards.tasks.columns.push({id:"notes", name:"Internal", width:150, type:"text"});
  state.boards.tasks.cells.t1 = {notes:"Only in Tasks"};
  state = access(state, "e3", {work:false, dashboard:false, board:false, projects:true});
  state = apply(state, "e1", {type:"setMemberRole", employeeId:"e3", role:"Manager", revision:member(state, "e3").accessRevision!});
  const snapshot = scopedWorkspace(state, "e3");
  assert.deepEqual(snapshot.tasks, []);
  assert(!snapshot.notifications.some(n=>n.taskId));
  assert.equal(snapshot.threads[0].body,"Staff");
  assert.deepEqual(snapshot.boards.tasks, createSeed().boards.tasks);
  assert.equal(snapshot.boards.standalone, undefined);
  assert(!snapshot.activity.some(a => a.taskId));
  const blocked:Command[] = [
    {type:"deleteProjects", ids:["p1"], taskIds:["t1","t2","t3"]},
    {type:"setBoardColumns", board:"tasks", columns:createSeed().boards.tasks.columns},
    {type:"setBoardCell", board:"tasks", rowId:"t1", columnId:"notes", value:"New value"},
    {type:"postUpdate", board:"tasks", rowId:"t1", body:"Work"},
    {type:"deleteTasks", ids:["t1"]},
    {type:"updateTask", taskId:"t1", input:{title:"New name"}},
    {type:"readNotification", notificationId:"t1e3"},
    {type:"deleteMistake", mistakeId:"unknown"},
    board("Private", false),
  ];
  for (const command of blocked) {
    assert.throws(() => apply(state, "e3", command), denied);
    assert.throws(() => applyCommand(state, command, "e3"), denied);
  }
  assert(workspaceSchema.safeParse(snapshot).success);
});

test("historical project updates follow Projects access and retired grants never grant it", () => {
  const seed=apply(createSeed(),"e1",{type:"createThread",projectId:"p2",title:"Legacy topic",body:"发布"});
  const person=member(seed,"e3");
  Object.assign(person,{pageAccess:{discussions:true,projects:false,work:false}});
  let state=workspaceSchema.parse(seed);
  assert.deepEqual(member(state,"e3").pageAccess,{projects:false,work:false});
  assert.deepEqual(scopedWorkspace(state,"e3").threads,[]);
  const post={type:"postUpdate",board:"projects",rowId:"p2",body:"New comment"} as const;
  assert.throws(()=>apply(state,"e3",post),denied);
  assert(!commandSchema.safeParse({type:"setPageAccess",employeeId:"e3",revision:0,pageAccess:{discussions:true}}).success);
  state=access(state,"e3",{projects:true,work:false});
  const visible=scopedWorkspace(state,"e3");
  assert.equal(visible.threads[0].body,"发布");
  assert.equal(visible.activity[0].discussionId,visible.threads[0].id);
  assert.deepEqual(visible.tasks,[]);
  state=apply(state,"e3",post);
  assert.equal(scopedWorkspace(state,"e3").threads[0].body,post.body);
  state=access(state,"e3",{projects:false,work:true});
  assert.deepEqual(scopedWorkspace(state,"e3").threads,[]);
  assert(!scopedWorkspace(state,"e3").activity.some(entry=>entry.discussionId));
});

test("granting Board access exposes all boards and revoking access hides them again", () => {
  const shared = board("Shared", true), legacy = board("Legacy", false);
  let state = apply(apply(createSeed(), "e2", shared), "e2", legacy);
  state = access(state, "e3", {board:false});
  assert.equal(scopedWorkspace(state, "e3").boards.standalone, undefined);
  assert.throws(() => apply(state, "e3", {type:"renameBoard", boardId:legacy.id, name:"Updated"}), denied);
  state = access(state, "e3", {board:true, team:true});
  state = access(state, "e4", {work:false});
  state = apply(state, "e3", {type:"renameBoard", boardId:shared.id, name:"共同"});
  state = apply(state, "e3", {type:"renameBoard", boardId:legacy.id, name:"Updated"});
  const view = scopedWorkspace(state, "e3");
  assert.deepEqual(view.boards.standalone?.map(b => b.name), ["共同", "Updated"]);
  assert.equal(view.employees.length, state.employees.length);
  assert.equal(member(view, "e4").pageAccess, undefined);
  assert.deepEqual(member(scopedWorkspace(state, "e1"), "e4").pageAccess, {work:false});
  state = access(state, "e3", {board:false});
  assert.equal(scopedWorkspace(state, "e3").boards.standalone, undefined);
});
