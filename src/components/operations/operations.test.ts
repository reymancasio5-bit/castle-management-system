import assert from "node:assert/strict";
import test from "node:test";
import { csvFromRows, nextFriday, insideDateRange, isOverdue, prompts, visibleWork } from "./metrics";
import { simulateReply } from "./assistant-logic";
import { createSeed } from "../../lib/seed";
import { applyCommand } from "../../lib/mock-api";

test("Friday assignments honor the current local week and cross year boundaries", () => {
  assert.equal(nextFriday(new Date(2026, 11, 31)), "2027-01-01");
  assert.equal(nextFriday(new Date(2027, 0, 1)), "2027-01-01");
  assert.equal(nextFriday(new Date(2027, 0, 2)), "2027-01-08");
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
  assert.equal(csvFromRows([["Title", "Hours"], ['Design, "phase 2"', "5"], ["=2+2", "1"]]),
    '"Title","Hours"\r\n"Design, ""phase 2""","5"\r\n"\'=2+2","1"');
});

test("dashboard and assistant show only the employee’s own assignments", () => {
  const workspace = createSeed();
  const sarah = workspace.employees.find(person => person.name === "Sarah Brooks")!;
  const administrator = workspace.employees.find(person => person.role === "Administrator")!;
  const employeeWork = visibleWork(workspace, sarah, sarah.role);
  assert.ok(employeeWork.tasks.length > 0);
  assert.ok(employeeWork.tasks.length < visibleWork(workspace, administrator, administrator.role).tasks.length);
  assert.ok(employeeWork.tasks.every(task => task.assigneeId === sarah.id));
  const overdueReply = simulateReply(prompts[1], workspace, sarah, sarah.role);
  assert.ok((overdueReply.taskIds ?? []).every(id => employeeWork.tasks.some(task => task.id === id)));
});

test("management assignment previews preserve workspace state until the proposal is applied", () => {
  const workspace = createSeed();
  const manager = workspace.employees.find(person => person.role === "Manager")!;
  const before = structuredClone(workspace);
  const { proposal } = simulateReply(prompts[2], workspace, manager, manager.role);
  assert.ok(proposal);
  assert.deepEqual(workspace, before);
  assert.equal(proposal.assigneeName, "Sarah Brooks");
  assert.equal(new Date(proposal.input.dueDate + "T12:00:00").getDay(), 5);
  const result = applyCommand(workspace, {type:"createTask", input:proposal.input, subtasks:proposal.subtasks}, manager.id);
  const created = result.tasks.find(task => task.title === "Supplier review")!;
  assert.equal(result.tasks.length, 36);
  assert.ok(created);
  assert.equal(created.assigneeId, workspace.employees.find(person => person.name === "Sarah Brooks")!.id);
  assert.equal(created.subtasks.length, 3);
  assert.ok(created.subtasks.every(item => !item.done));
});

test("employees cannot use the assistant to assign a colleague’s review", () => {
  const workspace = createSeed();
  const employee = workspace.employees.find(person => person.role === "Employee" && person.name !== "Sarah Brooks")!;
  assert.equal(simulateReply(prompts[2], workspace, employee, employee.role).proposal, undefined);
});
