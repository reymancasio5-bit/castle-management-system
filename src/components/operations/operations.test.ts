import assert from "node:assert/strict";
import test from "node:test";
import { updateFeed } from "../work/update-data";
import { boardRows } from "../boards/types";
import { csvFromRows, dayOffset, insideDateRange, isOverdue, visibleWork, visibleNotifications } from "./metrics";
import { createSeed } from "../../lib/seed";

test("local day offsets cross year boundaries", () => {
  assert.equal(dayOffset(1, new Date(2026, 11, 31)), "2027-01-01");
  assert.equal(dayOffset(0, new Date(2027, 0, 1)), "2027-01-01");
  assert.equal(dayOffset(6, new Date(2027, 0, 2)), "2027-01-08");
});

test("due-date filtering includes both endpoints, and ignores blank bounds", () => {
  assert.equal(insideDateRange("2026-12-01", "2026-12-01", "2026-12-05"), true);
  assert.equal(insideDateRange("2026-12-05", "", "2026-12-05"), true);
  assert.equal(insideDateRange("2026-12-06", "", "2026-12-05"), false);
});

test("only unfinished work due before today is overdue", () => {
  assert.equal(isOverdue({ status: "Done", dueDate: "2026-12-01" }, "2026-12-05"), false);
  assert.equal(isOverdue({ status: "To Do", dueDate: "2026-12-05" }, "2026-12-05"), false);
  assert.equal(isOverdue({ status: "In Review", dueDate: "2026-12-04" }, "2026-12-05"), true);
});

test("CSV export preserves quotes and commas while protecting spreadsheet formulas", () => {
  assert.equal(csvFromRows([["Title", "Hours"], ['Data Operations Team, "phase 2"', "5"], ["=2+2", "1"]]),
    '"Title","Hours"\r\n"Data Operations Team, ""phase 2""","5"\r\n"\'=2+2","1"');
});

test("dashboard shows only the employee’s own assignments", () => {
  const workspace = createSeed();
  const joey = workspace.employees.find(person => person.name === "Joey")!;
  const administrator = workspace.employees.find(person => person.role === "Administrator")!;
  const employeeWork = visibleWork(workspace, joey, joey.role);
  assert.ok(employeeWork.tasks.length > 0);
  assert.ok(employeeWork.tasks.length < visibleWork(workspace, administrator, administrator.role).tasks.length);
  assert.ok(employeeWork.tasks.every(task => task.assigneeId === joey.id));
});

test("task and project grants control each board independently", () => {
  const workspace = createSeed();
  const member = workspace.employees.find(p => p.name === "Joey")!;
  member.pageAccess = { work:true, projects:false };
  const scope = visibleWork(workspace, member, member.role);
  assert.equal(scope.tasks.length,workspace.tasks.length);
  assert.equal(scope.projects.length,0);
  assert.equal(visibleNotifications(workspace,member).length,1);
  assert.equal(boardRows(workspace,member).projects.length,0);
  const rows = boardRows(workspace,member,false,"tasks");
  assert.ok(rows.projects.every(p => !p.editable));
  assert.ok(rows.tasks.every(t => t.editable));
  assert.ok(updateFeed(workspace, member, "tasks", "t2"));
  assert.equal(updateFeed(workspace, member, "projects", "p1"),undefined);

  member.pageAccess = { work:false, projects:true, dashboard:true };
  assert.equal(visibleWork(workspace, member, member.role).tasks.length,0);
  assert.equal(visibleNotifications(workspace,member).length,0);
  assert.equal(boardRows(workspace,member).projects.filter(p=>p.editable).length,workspace.projects.length);
  assert.equal(updateFeed(workspace, member, "tasks", "t1"),undefined);
  assert.equal(member.role,"Employee");
});

test("project updates follow current project access", () => {
  const workspace = createSeed();
  const member = workspace.employees.find(p => p.name === "Joey")!;
  assert.equal(updateFeed(workspace,member,"projects","p2"),undefined);
  member.pageAccess = { projects:true };
  assert.equal(updateFeed(workspace,member,"projects","p2")?.title,workspace.projects[1].name);
  member.pageAccess = { projects:false };
  assert.equal(updateFeed(workspace,member,"projects","p2"),undefined);
});
