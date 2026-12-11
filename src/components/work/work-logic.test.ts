import { test } from "node:test";
import assert from "node:assert/strict";
import type { Project, Task } from "@/lib/domain";
import { filterTasks, isOverdue, canReview, canSubmit, visibleTasks, emptyFilters } from "./work-logic";

const base: Task = {
  id: "t1", title: "Supplier review", description: "", priority: "High", status: "To Do", projectId: "p1", assigneeId: "e3", dueDate: "2026-12-09", effort: 2,
  createdAt: "2026-12-07T09:00:00Z", updatedAt: "2026-12-07T09:00:00Z", comments: [], activity: [], attachments: [], submissions: [], subtasks: [],
};
const tasks: Task[] = [base, { ...base, id: "t2", title: "Supplier copy", status: "Done" }, { ...base, id: "t3", title: "Homepage", priority: "Low", status: "Blocked", dueDate: "2026-12-13", assigneeId: "e4", projectId: "p2" }];
const projects: Project[] = [
  { id: "p1", name: "Supplier launch", description: "", targetDate: "2026-12-31", color: "#bfd", ownerId: "e2", memberIds: ["e3"] },
  { id: "p2", name: "Website", description: "", targetDate: "2026-12-31", color: "#edf", ownerId: "e4", memberIds: ["e1"] },
];

test("combined search and overdue filters omit finished work and unrelated projects", () => {
  const hits = filterTasks(tasks, { ...emptyFilters, search: "supPLIER", project: "p1", priority: "High", status: "To Do", deadline: "Overdue" }, "Due soonest", "2026-12-10");
  assert.deepEqual(hits.map(t => t.title), ["Supplier review"]);
  assert.equal(isOverdue(tasks[1], "2026-12-10"), false);
});
test("upcoming deadlines include open tasks through the seventh day", () => {
  const filtered = filterTasks([...tasks, { ...base, title: "Boundary", dueDate: "2026-12-17" }, { ...base, title: "Later", dueDate: "2026-12-18" }], { ...emptyFilters, deadline: "Next 7 days" }, "Due soonest", "2026-12-10");
  assert.deepEqual(filtered.map(t => t.title), ["Homepage", "Boundary"]);
});
test("employees see assigned tasks, managers see team projects, administrators see all tasks", () => {
  assert.equal(visibleTasks(tasks, projects, "Employee", "e4").length, 1);
  assert.equal(visibleTasks(tasks, projects, "Manager", "e2").length, 2);
  assert.equal(visibleTasks(tasks, projects, "Administrator", "e1").length, 3);
});
test("review actions appear only for managers and administrators on work in review", () => {
  assert.equal(canReview("Employee", "In Review"), false);
  assert.equal(canReview("Manager", "In Review"), true);
  assert.equal(canReview("Administrator", "In Review"), true);
  assert.equal(canReview("Manager", "Done"), false);
});
test("employees can submit their own open work once and cannot submit completed work", () => {
  assert.equal(canSubmit("Employee", "e3", base), true);
  assert.equal(canSubmit("Employee", "e4", base), false);
  assert.equal(canSubmit("Employee", "e3", { ...base, status: "In Review" }), false);
  assert.equal(canSubmit("Employee", "e3", tasks[1]), false);
});
