import type { Employee, Mistake, Project, Task } from "@/lib/domain";
import { hasPage, pageRole } from "@/lib/page-access";
import { dateKey, dayOffset } from "./metrics";

export function visibleMistakes(mistakes: Mistake[], projects: Project[], viewer: Employee) {
  if (!hasPage(viewer,"dashboard") || !hasPage(viewer,"projects")) return [];
  const visible = new Set(projects.map(project => project.id));
  return mistakes.filter(item => visible.has(item.projectId) &&
    (pageRole(viewer,"dashboard") !== "Employee" || item.memberId === viewer.id));
}

export function registerOrder(a: Task, b: Task) {
  return Number(a.status === "Done") - Number(b.status === "Done") ||
    b.createdAt.localeCompare(a.createdAt) || a.dueDate.localeCompare(b.dueDate);
}

export function shortId(id: string) {
  return id.length > 12 ? id.slice(0, 8) : id;
}

export function workloadByMember(tasks: Task[]) {
  const counts = new Map<string, { total: number; done: number }>();
  for (const task of tasks) {
    const current = counts.get(task.assigneeId) ?? { total: 0, done: 0 };
    current.total++;
    if (task.status === "Done") current.done++;
    counts.set(task.assigneeId, current);
  }
  return counts;
}

// Bucket by local creation day so changing a deadline never moves an assignment.
export function dailyAssignments(tasks: Task[], week: number) {
  const counts = new Map<string, Map<string, number>>();
  for (const task of tasks) {
    const date = dateKey(new Date(task.createdAt));
    const day = counts.get(date) ?? new Map<string, number>();
    day.set(task.assigneeId, (day.get(task.assigneeId) ?? 0) + 1);
    counts.set(date, day);
  }

  // Page back through weeks with records, skipping long gaps between projects.
  const dates = Array.from(counts.keys()).sort().reverse();
  const ends: string[] = [];
  let start = "";
  for (const date of dates) {
    if (!start || date < start) {
      ends.push(date);
      start = dayOffset(-6, new Date(date + "T12:00:00"));
    }
  }
  const index = Math.min(week, Math.max(ends.length - 1, 0));
  const end = new Date((ends[index] ?? dateKey()) + "T12:00:00");
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = dayOffset(i - 6, end);
    const people = counts.get(date);
    return { date, people, total: people ? [...people.values()].reduce((sum, n) => sum + n, 0) : 0 };
  });
  return { days, index, hasEarlier: index + 1 < ends.length };
}
