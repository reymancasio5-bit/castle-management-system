import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema, workspaceSchema, type BoardAction, type BoardImportCommand, type Workspace } from "../src/lib/domain";
import { MockCastleApi } from "../src/lib/mock-api";
import { createSeed } from "../src/lib/seed";
import { applyWorkspaceCommand as apply, scopedWorkspace } from "../src/lib/workspace";
import { standaloneFeed } from "../src/components/work/update-data";

const boardId = crypto.randomUUID();
const imported: BoardImportCommand = {
  type: "importBoard", id: boardId, name: "上线清单", shared: true,
  columns: [
    {id:"name", name:"地址", type:"text", width:310},
    {id:"code", name:"Listing No.", type:"text", width:170},
    {id:"progress", name:"签约", type:"label", width:150, options:["已签约","待定"], colors:["#123456","#abcdef"]},
  ],
  groups: [{id:"draft", name:"Draft", color:"#ace123"}, {id:"live", name:"Live", color:"#123456"}],
  rows: [
    {id:"a", cells:{name:"北京", code:"0005", progress:"待定"}, groupId:"draft", updates:[{body:"已确认"}]},
    {id:"b", cells:{name:"上海", code:"AB", progress:"已签约"}, groupId:"live"},
  ],
};
const start = () => apply(createSeed(), "e3", imported);
const board = (state: Workspace) => state.boards.standalone![0];
function edit(state: Workspace, action: BoardAction, actor = "e3", revision?: number) {
  return apply(state, actor, {type:"changeBoard", boardId, action, revision});
}
const row = (state: Workspace, id: string) => board(state).rows.find(item => item.id === id)!;

test("Board-only members can mention others and see feedback without gaining access to staff profiles", () => {
  const target = { board:"standalone", boardId, rowId:"a" } as const;
  let state = apply(start(), "e3", { type:"toggleUpdateLike", ...target, updateId:"import-0" });
  state = apply(state, "e3", { type:"seeUpdates", ...target, updateIds:["import-0"] });
  state = apply(state, "e5", { type:"toggleUpdateLike", ...target, updateId:"import-0" });
  state.employees.find(p => p.id === "e5")!.pageAccess = { board:false };
  state.employees.find(p => p.id === "e6")!.accessStatus = "deactivated";
  const viewer = state.employees.find(p => p.id === "e4")!;
  viewer.pageAccess = { dashboard:false, work:false, projects:false, team:false, messages:false, board:true };
  const snapshot = scopedWorkspace(state, viewer.id);
  assert.deepEqual(snapshot.employees.map(p => p.id), [viewer.id]);
  assert.deepEqual(snapshot.boardParticipants?.map(p => p.id), ["e1", "e2", "e3", "e7"]);
  for (const person of snapshot.boardParticipants!) {
    assert.deepEqual(Object.keys(person).sort(), ["id", "initials", "name"]);
  }
  const feed = standaloneFeed(workspaceSchema.parse(snapshot), viewer, boardId, "a")!;
  assert.equal(feed.owner?.name, "Joey");
  assert.deepEqual(feed.members.map(p => p.id).sort(), ["e1", "e2", "e3", "e4", "e7"]);
  assert.deepEqual(feed.updates[0].likedBy, ["e3"]);
  assert.deepEqual(feed.updates[0].seenBy, ["e3"]);
  const posted = apply(state, viewer.id, { type:"postUpdate", ...target, body:"@Joey Please review" });
  assert(posted.notifications.some(n => n.boardId === boardId && n.recipientId === "e3"));
  viewer.pageAccess.board = false;
  const revoked = scopedWorkspace(state, viewer.id);
  assert.equal(revoked.boardMentionIds, undefined);
  assert.equal(revoked.boardParticipants, undefined);
});

test("updates, receipts and notifications belong to the exact board and item even with repeated IDs",()=>{
  const other=crypto.randomUUID();
  let state=apply(start(),"e3",{...imported,id:other,shared:false});
  const target={board:"standalone",boardId,rowId:"a"} as const;
  const person=state.employees.find(p=>p.id==="e4")!;
  const post={type:"postUpdate",...target,body:"@"+person.name+" 请核对",parentId:"import-0"} as const;
  const before=state;
  state=apply(state,"e3",post);
  const reply=row(state,"a").updates![1];
  assert.equal(reply.authorId,"e3");
  assert.equal(reply.parentIndex,0);
  assert(reply.id && reply.createdAt);
  assert.deepEqual(state.tasks,before.tasks);
  assert.deepEqual(state.threads,before.threads);
  assert.deepEqual(state.activity,before.activity);
  assert.deepEqual(state.boards.standalone![1],before.boards.standalone![1]);
  assert.equal(row(state,"b").activity,undefined);
  assert.equal(row(state,"a").activity?.[0].actorId,"e3");
  assert.throws(()=>apply(state,"e3",{...post,parentId:reply.id}),{status:404});
  assert.throws(()=>apply(state,"e4",{...post,boardId:crypto.randomUUID()}),{status:404});
  const mention=scopedWorkspace(state,"e4").notifications.find(n=>n.boardId===boardId)!;
  assert.equal(mention.rowId,"a");
  assert.equal(mention.updateId,"import-0");
  const read={type:"seeUpdates",...target,updateIds:["import-0"]} as const;
  const revision=board(state).revision;
  for(let i=0;i<2;i++) state=apply(state,"e4",{...read,updateIds:[...read.updateIds]});
  assert.equal(board(state).revision,revision);
  assert.deepEqual(row(state,"a").updates![0].seenBy,["e4"]);
  assert.throws(()=>apply(state,"e4",{...read,updateIds:["import-0","missing"]}),{status:404});
  state=apply(state,"e4",{type:"toggleUpdateLike",...target,updateId:"import-0"});
  assert.deepEqual(row(state,"a").updates![0].likedBy,["e4"]);
  state=apply(state,"e1",{type:"setPageAccess",employeeId:"e4",revision:0,pageAccess:{board:false}});
  assert(!scopedWorkspace(state,"e4").notifications.some(n=>n.id===mention.id));
  assert.throws(()=>apply(state,"e4",{type:"readNotification",notificationId:mention.id}),{status:403});
  state=apply(state,"e3",post);
  assert.equal(state.notifications.filter(n=>n.boardId===boardId && n.recipientId==="e4").length,1);
  state=edit(state,{kind:"deleteItems",rowIds:["a"]});
  assert(!state.notifications.some(n=>n.id===mention.id));
});

test("updates reject forged targets, author data, file metadata and writes after access is revoked",()=>{
  const state=start();
  const post={type:"postUpdate",board:"standalone",boardId,rowId:"a",body:"Hi"} as const;
  assert(!commandSchema.safeParse({...post,boardId:undefined}).success);
  assert(!commandSchema.safeParse({...post,board:"tasks"}).success);
  assert(!commandSchema.safeParse({...post,board:"projects"}).success);
  assert(!commandSchema.safeParse({...post,authorId:"e1"}).success);
  assert(!commandSchema.safeParse({...post,body:"bad\0text"}).success);
  assert.throws(()=>apply(state,"e4",{...post,demoFiles:[]}),{code:"DEMO_ONLY"});
  const denied=state.employees.find(p=>p.id==="e4")!;
  denied.pageAccess={board:false};
  assert.throws(()=>apply(state,"e4",post),{status:403});
  assert(!scopedWorkspace(state,"e1").boardMentionIds?.includes(denied.id));
  const hidden=edit(state,{kind:"archiveItems",rowIds:["a"]});
  assert.throws(()=>apply(hidden,"e3",post),{code:"ARCHIVED"});
});

test("any member with Board access can start an empty board and edit their own structure", () => {
  let state = apply(createSeed(), "e3", {type:"createBoard", id:boardId, name:"Empty", shared:false});
  assert.equal(board(state).ownerId, "e3");
  assert.equal(board(state).rows.length, 0);
  assert.equal(scopedWorkspace(state, "e2").boards.standalone?.[0].shared, true);
  const first = board(state).groups[0];
  state = edit(state, {kind:"deleteGroup", groupId:first.id});
  state = edit(state, {kind:"saveItem", name:"New", cells:{date:"2026-04-03", status:"Done", person:"张三"}});
  const item = board(state).rows[0];
  assert.deepEqual(item.cells, {name:"New",date:"2026-04-03", status:"Done", person:"张三"});
  state = edit(state, {kind:"deleteItems",rowIds:[item.id]});
  assert.equal(board(workspaceSchema.parse(state)).rows.length, 0);
  assert.equal(board(state).groups.length, 0);
  state.employees.find(p => p.id === "e3")!.pageAccess = {board:false};
  assert.throws(() => edit(state, {kind:"deleteBoard"}), {status:403});
  assert.throws(() => apply(state,"e3",{type:"createBoard", id:crypto.randomUUID(), name:"Blocked", shared:false}), {status:403});
});

test("all boards and copies are shared while board management uses current permissions", () => {
  const seed = start();
  assert(!commandSchema.safeParse({type:"changeBoard",boardId,action:{kind:"setSharing",shared:false}}).success);
  const managed = edit(seed,{kind:"duplicateColumn",columnId:"code"},"e4");
  assert.equal(board(managed).columns.length, 4);
  seed.employees.find(p => p.id === "e4")!.pageAccess = {board:false};
  for (const action of [
    {kind:"deleteBoard"}, {kind:"deleteColumn",columnId:"code"},
    {kind:"deleteGroup",groupId:"draft"}, {kind:"duplicateBoard",id:crypto.randomUUID(),name:"Copy"},
  ] as BoardAction[]) assert.throws(() => edit(seed,action,"e4"), {status:403});
  assert.throws(() => edit(seed,{kind:"duplicateBoard",id:boardId,name:"Duplicate"}), {status:409});
  const id = crypto.randomUUID();
  const copies = edit(seed,{kind:"duplicateBoard",id,name:"Admin Copy"},"e1");
  const copy = copies.boards.standalone![1];
  assert.equal(copy.ownerId, "e1");
  assert.equal(copy.shared, true);
  assert.equal(scopedWorkspace(copies,"e2").boards.standalone?.length, 2);
  assert.deepEqual(copy.rows,board(seed).rows);
  const removed = edit(copies,{kind:"deleteBoard"});
  assert.equal(board(removed).id,id);
  assert.equal(removed.boards.standalone?.length,1);
  assert.deepEqual(removed.projects,seed.projects);
  assert.deepEqual(removed.tasks,seed.tasks);
});

test("column changes preserve original values, including archived rows, and reject destructive conversions", () => {
  let state = start();
  const [name, code, progress] = board(state).columns;
  assert.throws(() => edit(state,{kind:"updateColumn",column:{...code,type:"numbers"}}),{code:"INVALID_CELL"});
  assert.equal(row(state,"a").cells.code,"0005");
  assert.throws(() => edit(state,{kind:"deleteColumn",columnId:"name"}),{code:"INVALID_COLUMN"});
  assert.throws(() => edit(state,{kind:"moveColumn",columnId:"code",beforeId:"name"}),{code:"INVALID_COLUMN"});
  assert.throws(() => edit(state,{kind:"updateColumn",column:{...name,type:"label"}}),{code:"INVALID_COLUMN"});
  state = edit(state,{kind:"updateColumn",column:{...name,name:"Property",width:420}});
  state = edit(state,{kind:"archiveItems",rowIds:["a"]});
  const relabeled = {...progress, options:["已签约","谈判中"], colors:["#11ee33","#bb44cc"]};
  assert.throws(() => edit(state,{kind:"updateColumn",column:relabeled}),{code:"INVALID_CELL"});
  state = edit(state,{kind:"updateColumn",column:relabeled,labelMap:{"待定":"谈判中"}});
  assert.equal(row(state,"a").cells.progress,"谈判中");
  assert.equal(row(state,"b").cells.progress,"已签约");
  const field = {id:"notes",name:"Details",type:"long-text",width:200};
  state = edit(state,{kind:"addColumn",column:field});
  state = edit(state,{kind:"moveColumn",columnId:field.id,beforeId:"code"});
  state = edit(state,{kind:"duplicateColumn",columnId:"code"});
  const duplicate = board(state).columns[3];
  assert.notEqual(duplicate.id, "code");
  state = edit(state,{kind:"deleteColumn",columnId:"code"});
  assert.equal(row(state,"a").cells[duplicate.id],"0005");
  assert.equal(row(state,"b").cells.code,undefined);
  assert.deepEqual(board(state).columns.map(c => c.id),["name","notes",duplicate.id,"progress"]);
  assert.equal(board(state).columns[0].width,420);
  assert.throws(() => edit(state,{kind:"addColumn",column:field}),{code:"DUPLICATE_ID"});
  assert.throws(() => edit(state,{kind:"addColumn",column:{...field,id:"file",type:"files"}}),{code:"INVALID_COLUMN"});
});

test("shared boards support atomic bulk changes and reject stale or invalid edits", () => {
  const seed = start();
  const set: BoardAction = {kind:"setCells", rowIds:["a","b"], columnId:"progress",value:"已签约"};
  const state = edit(seed,set,"e4",0);
  assert.equal(board(state).revision,1);
  assert.equal(row(state,"a").cells.progress,"已签约");
  assert.throws(() => edit(state,{kind:"deleteItems",rowIds:["a"]},"e4",0),{code:"STALE_BOARD"});
  assert.throws(() => edit(state,{...set,rowIds:["a","missing"]}),{status:404});
  assert.throws(() => edit(state,{...set,value:"unknown"}),{code:"INVALID_CELL"});
  assert.throws(() => edit(state,{kind:"saveItem",rowId:"b",name:"Changed",cells:{code:"888",progress:"???"}}),{code:"INVALID_CELL"});
  assert.equal(row(state,"b").cells.code,"AB");
  const changed = edit(state,{kind:"saveItem",rowId:"b",name:"Changed",groupId:"draft",cells:{code:""}},"e4");
  assert.deepEqual(row(changed,"b").cells,{name:"Changed",progress:"已签约"});
  const moved = edit(changed,{kind:"moveItems",rowIds:["b"],groupId:"draft",beforeId:"a"},"e4");
  assert.deepEqual(board(moved).rows.map(item => item.id),["b","a"]);
  assert.throws(() => edit(moved,{kind:"moveItems",rowIds:["a"],groupId:"live",beforeId:"b"}),{code:"STALE_BOARD"});
  assert.equal(board(seed).revision,undefined);
  assert.equal(row(seed,"a").cells.progress,"待定");
});

test("inline edits reject stale cells and still allow concurrent changes to other fields", () => {
  const command = {type:"editBoardItem",boardId,rowId:"a",columnId:"code",expectedValue:"0005",value:""} as const;
  const changed = apply(start(),"e4",command);
  assert.throws(() => apply(changed,"e3",{...command,value:"0012"}),{code:"STALE_CELL",status:409});
  const unrelated = apply(changed,"e3",{...command,columnId:"progress",expectedValue:"待定",value:"已签约"});
  const next = apply(unrelated,"e3",{...command,expectedValue:"",value:"0012"});
  assert.equal(row(next,"a").cells.code,"0012");
  assert.equal(row(next,"a").cells.progress,"已签约");
});

test("subitems move, copy, archive and restore with the parent without losing independent archives", () => {
  const add = {kind:"saveItem", parentId:"a", name:"Inspect", cells:{code:"010"}} as const;
  let state = edit(start(), add);
  const child = board(state).rows.at(-1)!;
  assert.equal(child.groupId,"draft");
  assert.throws(() => edit(state,{...add,parentId:child.id}),{code:"INVALID_PARENT"});
  state = edit(state,{...add,name:"Listed"});
  const other = board(state).rows.at(-1)!;
  state = edit(state,{kind:"moveItems",rowIds:["a"],groupId:"live"});
  assert.equal(row(state,child.id).groupId,"live");
  state = edit(state,{kind:"archiveItems",rowIds:[other.id]});
  state = edit(state,{kind:"archiveItems",rowIds:["a"]});
  assert.equal(row(state,child.id).archived,true);
  assert.throws(() => edit(state,{kind:"restoreItems",rowIds:[child.id]}),{code:"ARCHIVED"});
  assert.throws(() => apply(state,"e4",{type:"editBoardItem",boardId,rowId:"a",columnId:"code",value:"2"}),{code:"ARCHIVED"});
  state = edit(state,{kind:"restoreItems",rowIds:["a"]});
  assert.equal(row(state,child.id).archived,undefined);
  assert.equal(row(state,other.id).archived,true);
  state = edit(state,{kind:"duplicateItems",rowIds:["a",child.id]});
  const [copy,sub] = board(state).rows.slice(-2);
  assert.notEqual(copy.id,"a");
  assert.equal(sub.parentId,copy.id);
  state = edit(state,{kind:"moveItems",rowIds:[child.id],groupId:"draft"});
  assert.equal(row(state,child.id).parentId,undefined);
  state = edit(state,{kind:"deleteItems",rowIds:["a",copy.id]});
  assert.deepEqual(board(state).rows.map(r => r.id),["b",child.id]);
});

test("group changes preserve imported rows and child references", () => {
  let state = edit(start(),{kind:"addGroup",group:{id:"test",name:"First",color:"#00bb11"}});
  state = edit(state,{kind:"moveGroup",groupId:"test",beforeId:"draft"});
  state = edit(state,{kind:"updateGroup",group:{id:"test",name:"Ready",color:"#1122aa"}});
  assert.equal(board(state).groups[0].name,"Ready");
  assert.throws(() => edit(state,{kind:"addGroup",group:{id:"x",name:"Bad",color:"url(a)"}}),{code:"INVALID_GROUP"});
  state = edit(state,{kind:"saveItem",name:"Child",parentId:"a",cells:{}});
  state = edit(state,{kind:"duplicateGroup",groupId:"draft"});
  const group = board(state).groups[2];
  const [parent,child] = board(state).rows.filter(item => item.groupId === group.id);
  assert.equal(child.parentId,parent.id);
  state = edit(state,{kind:"deleteGroup",groupId:"draft"});
  assert.equal(row(state,"a").groupId,undefined);
  assert.equal(board(state).rows.length,5);
  assert.equal(row(state,parent.id).groupId,group.id);
});

test("updates and replies are attributed by Castle, scoped and kept across demo reloads", async () => {
  let value = "";
  const storage = {getItem:()=>value || null,setItem:(_key:string,json:string)=>{value=json;}};
  const api = new MockCastleApi(createSeed(),storage);
  api.setActor("e3");
  await api.execute(imported);
  api.setActor("e4");
  const command = {type:"changeBoard",boardId,action:{kind:"postUpdate",rowId:"a",body:"  收到  ",parentIndex:0}} as const;
  await api.execute(command);
  const reopened = new MockCastleApi(createSeed(),storage);
  const state = await reopened.getWorkspace();
  const [first,reply] = row(state,"a").updates!;
  assert.deepEqual(first,{body:"已确认"});
  assert.equal(reply.body,"收到");
  assert.equal(reply.authorName,state.employees.find(p => p.id === "e4")!.name);
  assert(reply.createdAt && Date.parse(reply.createdAt));
  assert.equal(reply.parentIndex,0);
  assert.throws(() => edit(state,{...command.action,parentIndex:1}),{code:"INVALID_PARENT"});
  assert(!commandSchema.safeParse({...command,action:{...command.action,authorName:"Fake"}}).success);
  assert(!commandSchema.safeParse({...command,action:{...command.action,body:"bad\0"}}).success);
  assert(!commandSchema.safeParse({...command,action:{kind:"deleteItems",rowIds:["a","a"]}}).success);
  assert(!commandSchema.safeParse({...imported,rows:[{...imported.rows[0],updates:[reply,reply]}]}).success);
});
