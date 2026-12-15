import test from "node:test";
import assert from "node:assert/strict";
import { createSeed } from "../../lib/seed";
import { applyCommand } from "../../lib/mock-api";
import { importFields, mapHeaders, parseCsv, prepareImport } from "./csv";

test("CSV keeps quoted commas, escaped quotes, embedded newlines, BOMs and empty cells",() => {
  const csv = parseCsv('\uFEFFTask,Assignee,Description\r\n"Check ""fees"", Q2",,"First\r\nSecond"\r\n');
  assert.deepEqual(csv.headers,["Task","Assignee","Description"]);
  assert.deepEqual(csv.rows,[['Check "fees", Q2',"","First\nSecond"]]);
  assert.throws(() => parseCsv('Name,Person\n"Unclosed,Joey'),/quoted/);
  assert.throws(() => parseCsv('Name,Person\nMissing'),/columns/);
});

test("CSV task preview resolves people and projects and converts custom values before writing",() => {
  const workspace = createSeed();
  const columns = workspace.boards.tasks.columns;
  columns.push({id:"check",name:"Confirmed",type:"checkbox",width:100},
    {id:"range",name:"Schedule",type:"timeline",width:200});
  const csv = parseCsv("Title,Assignee,Due date,Hours,Project,Confirmed,Schedule,Progress\nCheck invoice,joey@castle.example,2027-01-10,2,Data Operations,Yes,2027-01-08 – 2027-01-10,100%");
  const fields = mapHeaders(csv.headers,importFields("tasks",columns));
  const [command] = prepareImport("tasks",csv.rows,fields,workspace,"p2");
  assert.equal(command.type,"createTask");
  assert.equal(command.input.assigneeId,"e3");
  assert.equal(command.input.projectId,"p1");
  assert.equal(command.input.effort,2);
  assert.equal(command.input.dueDate,"2027-01-10");
  assert.deepEqual(command.cells,{check:"true",range:"2027-01-08/2027-01-10"});
  const result = applyCommand(workspace,command);
  assert.deepEqual(result.boards.tasks.cells[result.tasks[0].id],command.cells);
  assert.equal(workspace.tasks.length,3);
});

test("project import uses real members, skips computed fields and checks all rows and permissions",() => {
  const workspace = createSeed();
  const csv = parseCsv('Project,Owner,Members,Target date,Hours\nNew listings,Arfey Li,"Echo, Julia",2027-01-15,10');
  const fields = mapHeaders(csv.headers,importFields("projects",workspace.boards.projects.columns));
  const [command] = prepareImport("projects",csv.rows,fields,workspace,"");
  assert.equal(command.type,"createProject");
  assert.deepEqual(command.input.memberIds,["e1","e6","e7"]);
  assert.equal(fields.at(-1),"");
  assert.throws(() => prepareImport("projects",[...csv.rows,["Other","Unknown","","",""]],fields,workspace,""),/Row 3/);
  assert.throws(() => prepareImport("projects",[["Other","Julia","","2027-02-31",""]],fields,workspace,""),/Row 2/);
  assert.throws(() => prepareImport("projects",csv.rows,["name","name"],workspace,""),/different/);
  assert.throws(() => prepareImport("projects",csv.rows,fields,{...workspace,viewerId:"e3"},""),/manager/);
});
