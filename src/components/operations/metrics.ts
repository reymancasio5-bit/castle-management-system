import type { Employee, Task, Workspace } from "@/lib/domain";
import { fullPage, hasPage } from "@/lib/page-access";
import { workScope } from "@/lib/work-access";
import { accessibleProjects, memberTasks } from "../work/work-logic";

export const prompts = [
  "Summarize this week’s progress",
  "Show overdue tasks",
  "Assign a supplier review to Joey for Friday",
] as const;

export function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function dayOffset(days: number, from = new Date()) {
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}

export function nextFriday(from = new Date()) {
  return dayOffset((5 - from.getDay() + 7) % 7, from);
}

export function prettyDate(value: string) {
  return new Date(value.length === 10 ? value + "T12:00:00" : value)
    .toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function insideDateRange(value: string, start: string, end: string) {
  return (!start || value >= start) && (!end || value <= end);
}

export function isOverdue(task: Pick<Task, "dueDate" | "status">, today = dateKey()) {
  return task.status !== "Done" && task.dueDate < today;
}

export function visibleWork(workspace: Workspace, employee: Employee, role: Employee["role"]) {
  return {
    tasks: memberTasks(workspace.tasks, workspace.projects, employee),
    projects: hasPage(employee,"projects")
      ? accessibleProjects(workspace.projects, fullPage(employee,"projects") ? "Administrator" : role, employee.id) : [],
  };
}

export function progressByProject(tasks: Task[]) {
  const groups = new Map<Task["projectId"], { count: number; done: number }>();
  for (const task of tasks) {
    const group = groups.get(task.projectId) ?? { count: 0, done: 0 };
    group.count++;
    if (task.status === "Done") group.done++;
    groups.set(task.projectId, group);
  }
  return groups;
}

export function visibleNotifications(workspace: Workspace, employee: Employee) {
  const { canRead } = workScope(employee, workspace.projects, workspace.tasks, workspace.boards.standalone);
  return workspace.notifications.filter(item => item.recipientId === employee.id && canRead(item));
}

export function csvFromRows(rows: string[][]) {
  return rows.map(row => row.map(value => {
    const safe = /^[=+@\-\t\r\n]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
}

export function plural(count: number, one: string, many = one + "s") {
  return `${count} ${count === 1 ? one : many}`;
}
