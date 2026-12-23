import assert from "node:assert/strict";
import test from "node:test";
import { createSeed } from "@/lib/seed";
import { applyWorkspaceCommand } from "@/lib/workspace";
import { readList } from "./column-values";
import { structureSheet } from "./import-structure";
import { defaultOptions, planImport } from "./import-plan";

function setup(rows: string[][], file = "Sample.csv") {
  const sheet = structureSheet([{name: "Sheet", rows}], 0);
  const options = defaultOptions(sheet, file);
  return {sheet, options, run: () => planImport(sheet, options)};
}

test("Monday preserves group and label colors, Chinese titles and linked updates on a separate board", () => {
  const sheet = structureSheet([{name:"Sheet", rows: [
    ["房源进度"], ["新组"], ["Task","Subitems","城市","签约","分组","Item ID (auto generated)"],
    ["海边小屋","","青岛","已发送","A","001"], ["花园","","苏州","完成","B","002"],
  ], colors: new Map([["1:0",{font:"#F09933"}],["3:3",{fill:"#00C875"}],["4:3",{fill:"#501A23"}]])},
  {name: "Updates", rows: [
    ["Post ID", "Item ID", "Parent Post ID", "Update Content"], ["1", "002", "", "收到"], ["2", "002", "1", "谢谢"],
  ]}], 0);
  const options = defaultOptions(sheet, "Board.xlsx");
  const {command} = planImport(sheet, options);
  assert.equal(command.name, "房源进度");
  assert.equal(command.shared, false);
  assert.deepEqual(command.columns.map(c => c.name), ["Task","城市","签约","分组","Subitems","Item ID (auto generated)"]);
  assert.deepEqual(command.columns[0], {id: "name", name: "Task", width: 300, type: "text"});
  assert.equal(command.columns[1].width, 120);
  assert.equal(command.columns[2].width, 105);
  assert.deepEqual(command.columns[2].colors, ["#00C875","#501A23"]);
  assert.equal(command.groups[0].color,"#F09933");
  assert.equal(command.rows[0].cells.name, "海边小屋");
  assert.equal(command.rows[0].updates, undefined);
  assert.deepEqual(command.rows[1].updates, [{body:"收到"},{body:"谢谢",parentIndex:0}]);
  options.includeUpdates = false;
  assert.equal(planImport(sheet, options).command.rows[1].updates, undefined);
});

test("Monday people columns keep external display names and allow overriding the suggested type", () => {
  const {options,run} = setup([
    ["注册"], ["待上线"], ["Task","People","专员","Item ID (auto generated)"],
    ["花园","林小明, Yuki","李丽","001"], ["海边","Anne","王刚","002"],
  ], "Work.xlsx");
  assert.deepEqual(options.mapping.slice(1,3), ["new:person-name","new:person-name"]);
  options.mapping[2] = "new:text";
  const {command} = run();
  assert.equal(command.columns[2].type, "text");
  assert.equal(command.rows[0].cells[command.columns[1].id], "林小明, Yuki");
});

test("CSV and Plaky suggest editable assignees instead of fixed options for repeated names", () => {
  for (const id of ["Reference","Item/Subitem Id"]) {
    const {options,run} = setup([
      ["Title",id,"Assigned To","负责人","Owner","Sales"],
      ...["A","B","C","D"].map(name=>[name,name,"Ana","李丽","name@example.com","25"]),
    ]);
    assert.deepEqual(options.mapping.slice(2),["new:person-name","new:person-name","new:email","new:numbers"]);
    const {command}=run();
    const person=command.columns.find(c=>c.name==="负责人")!;
    assert.equal(command.rows[0].cells[person.id],"李丽");
  }
});

test("Plaky keeps duplicate item titles, multiple date fields, tags, links, long notes and metadata", () => {
  const long = "评论\n".repeat(800).trim();
  const {run,options} = setup([
    ["Item/Subitem Id","Mistake Files","Title","Group","Listing Due Date","Go live Due Date","Listing Status","Channel","Item/Subitem Link","Notes"],
    ["0007","","同名","Active","02/03/2026","09/04/2026","Waiting","One,Two","https://example.com/a",long],
    ["0008","","同名","Listed","","16/04/2026","Listed","One","https://example.com/b",""],
  ], "Sample Board_Main table_01-02-2025_01-02-03-am.csv");
  assert.equal(options.name, "Sample Board");
  options.shared = true;
  const {command, destinations, normalized} = run();
  assert.equal(command.shared, true);
  assert.equal(command.columns[0].name, "Title");
  assert.deepEqual(command.columns.slice(-3).map(c => c.name), ["Item/Subitem Id","Mistake Files","Item/Subitem Link"]);
  assert.deepEqual(destinations.map(d => d.name), ["Group", ...command.columns.map(c => c.name)]);
  assert.deepEqual(destinations.slice(0, 3).map(d => normalized[0][d.index]), ["Active", "同名", "2026-03-02"]);
  const [a,b] = command.rows;
  assert.notEqual(a.id,b.id);
  const column = (name: string) => command.columns.find(c => c.name === name)!;
  const value = (name: string) => a.cells[column(name).id];
  assert.equal(value("Item/Subitem Id"), "0007");
  assert.equal(value("Listing Due Date"), "2026-03-02");
  assert.equal(value("Go live Due Date"), "2026-04-09");
  assert.equal(b.cells[column("Listing Due Date").id], undefined);
  assert.equal(column("Listing Status").type, "label");
  assert.deepEqual(readList(value("Channel")), ["One","Two"]);
  assert.equal(readList(value("Item/Subitem Link"))[0], "https://example.com/a");
  assert.equal(value("Notes"), long);
  assert.deepEqual(command.groups.map(g => g.name), ["Active","Listed"]);
  assert.equal(b.groupId,command.groups[1].id);
});

test("editing mappings, dates and the board name preserves original source line numbers on errors", () => {
  const {options,run} = setup([
    ["Report"], [], ["编号","自定义名称","Due date","Cost","Owner"], ["003","窗户","08/11/2026","1","Someone"],
  ]);
  assert.deepEqual(options.mapping,["new:text","name","new:date","new:numbers","new:person-name"]);
  options.mapping[4]="new:email";
  assert.throws(run, /Row 4.*Owner/);
  options.mapping[4]="new:text";
  options.mapping[3]="";
  options.name = "  自选名称  ";
  options.dateOrder="mdy";
  const {command} = run();
  assert.equal(command.name,"自选名称");
  assert.deepEqual(command.columns.map(c => c.name), ["自定义名称","编号","Due date","Owner"]);
  assert.deepEqual(Object.values(command.rows[0].cells), ["窗户","003","2026-08-11","Someone"]);
  options.mapping[4]="name";
  assert.throws(run, /exactly one item name/);
  options.mapping[1]="new:text";
  assert.equal(run().command.rows[0].cells.name,"Someone");
  options.mapping[1]=options.mapping[0]="@group";
  assert.throws(run, /one group/);
});

test("Plaky source IDs become board links even when the child comes first and names match", () => {
  const {run,options,sheet} = setup([
    ["Item/Subitem ID","Item Parent ID","Item/Subitem","Group","Status"],
    ["3","01","Child","","Open"],["1","","房源","Other","Done"],["01","","房源","Team","Done"],
    ["4","01","Explicit Group","Other","Done"],
  ]);
  const {command} = run();
  const [child,,parent,independent] = command.rows;
  assert.equal(child.parentId,parent.id);
  assert.equal(child.groupId,parent.groupId);
  assert.equal(independent.parentId,undefined);
  const field = (label:string) => command.columns.find(c=>c.name === label)!.id;
  assert.equal(child.cells[field("Item Parent ID")],"01");
  assert.equal(child.cells[field("Parent item")],"房源");
  const state = applyWorkspaceCommand(createSeed(),"e3",command);
  assert.equal(state.boards.standalone![0].rows[0].parentId,parent.id);
  options.mapping[sheet.groupIndex] = "new:text";
  options.mapping[4] = "@group";
  const regrouped = run().command;
  assert.equal(regrouped.rows[0].parentId,undefined);
  assert.equal(regrouped.rows[3].parentId,undefined);
});

test("nested Monday subitems use the preceding row and retain imported child fields and updates", () => {
  const sheet = structureSheet([{name:"Board",rows:[
    ["Listing Review"],["Pending"],["Name","Subitems","Status","Item ID"],
    ["House"],["","Subitems","Status","Item ID"],["","Kitchen","Done","02"],
    ["House","","Ready","03"],["","Subitems","Inspector","Item ID"],["","101","张三","04"],["","102"],
  ]},{name:"Updates",rows:[["Item ID","Update Content"],["04","已确认"]]}],0);
  const {command} = planImport(sheet,defaultOptions(sheet,"Review.xlsx"));
  const [first,child,second,other,last] = command.rows;
  assert.equal(child.parentId,first.id);
  assert.equal(other.parentId,second.id);
  assert.equal(last.parentId,second.id);
  assert.equal(other.cells[command.columns.find(c=>c.name==="Inspector")!.id],"张三");
  assert.equal(other.updates?.[0].body,"已确认");
  assert.equal(last.cells.name,"102");
});

test("employee imports do not assign tasks, link projects or default empty fields", () => {
  const {run} = setup([
    ["Task","Owner","Status","Priority","Project","Custom","Custom","Hours","Confirmed"],
    ["花园","Outside","Done","","External","A","B","2","true"],
  ]);
  const data = createSeed();
  const next = applyWorkspaceCommand(data, "e3", run().command);
  assert.deepEqual(next.tasks,data.tasks);
  assert.deepEqual(next.projects,data.projects);
  assert.deepEqual(next.boards.tasks,data.boards.tasks);
  assert.deepEqual(next.boards.projects,data.boards.projects);
  const board = next.boards.standalone![0];
  assert.equal(board.ownerId, "e3");
  assert.equal(board.columns.some(c => c.builtin), false);
  assert.deepEqual(board.columns.slice(5).map(c => c.name),["Custom","Custom (2)","Hours","Confirmed"]);
  assert.deepEqual(board.columns.slice(-2).map(c => c.type),["numbers","checkbox"]);
  assert.deepEqual(Object.values(board.rows[0].cells),["花园","Outside","Done","External","A","B","2","true"]);
});

test("invalid rows and forced type conversions block the whole import", () => {
  const {run,options} = setup([
    ["Title","Date","URL","Verified"], ["One","2027-02-28","https://example.org","是"],
    ["Two","2027-02-31","javascript:alert(1)","否"],
  ]);
  assert.equal(options.mapping[1], "new:text");
  options.mapping[1]="new:date";
  assert.throws(run, /Row 3.*Date/);
  options.mapping[1]="new:text";
  options.mapping[2]="new:link";
  assert.throws(run, /Row 3.*URL/);
  options.mapping[2]="";
  options.mapping[3]="new:checkbox";
  const {command} = run();
  assert.deepEqual(command.rows.map(r => r.cells[command.columns[2].id]),["true","false"]);
  assert.throws(setup([["Title","Notes"],["","Missing name"]]).run, /Row 2.*name/);
  assert.throws(setup([["Title","Notes"],["Oversized","a".repeat(32001)]]).run, /Row 2/);
});
