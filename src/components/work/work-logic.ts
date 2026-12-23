import type { Task, Project, Employee } from "@/lib/domain";
import { hasPage, pageRole } from "@/lib/page-access";
import { canUseProject } from "@/lib/work-access";
import { taskAccess } from "@/lib/task-access";
import { localDay } from "@/lib/local-day";

export const taskStatuses = ["To Do", "In Progress", "Blocked", "In Review", "Done"] as const;
export const taskPriorities = ["High", "Medium", "Low"] as const;
export const deadlineFilters = ["Overdue", "Due today", "Next 7 days"] as const;
export const sortChoices = ["Due soonest", "Highest priority", "Title A–Z"] as const;
export const emptyFilters = { search: "", assignee: "", project: "", priority: "", status: "", deadline: "" };
export type Filters = typeof emptyFilters;
type Role = Employee["role"];

export { localDay };

export function formatDay(day: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(day.slice(0, 10) + "T12:00:00"));
}

export function isOverdue(task: Task, today = localDay()) {
  return task.status !== "Done" && task.dueDate < today;
}

export function canReview(role: Role, status: Task["status"]) {
  return role !== "Employee" && status === "In Review";
}

export function canSubmit(role: Role, personId: string, task: Task) {
  return (role !== "Employee" || personId === task.assigneeId) && task.status !== "In Review" && task.status !== "Done";
}

export function accessibleProjects(projects: Project[], role: Role, personId: string) {
  projects = projects.filter(project => !project.archived);
  if (role === "Administrator") return projects;
  return projects.filter(project => project.ownerId === personId || project.memberIds.includes(personId));
}

// Project membership can be used in a task form or discussion without granting
// the ability to open and manage the Projects page.
export function projectAccess(project: Project, viewer: Employee, page: "projects" | "discussions") {
  return !project.archived && canUseProject(viewer, page, project);
}

export function canDiscuss(project: Project, viewer: Employee) {
  return projectAccess(project, viewer, "discussions");
}

export function memberTasks(tasks: Task[], projects: Project[], viewer: Employee) {
  return hasPage(viewer, "work") ? visibleTasks(tasks, projects, pageRole(viewer, "work"), viewer.id) : [];
}

export const noProjectLabel = "No project";

export function projectLabels(projects: Project[]) {
  const labels = new Map<string | null, string>([[null, noProjectLabel]]);
  for (const project of projects) labels.set(project.id, project.name);
  return labels;
}

export function visibleTasks(tasks: Task[], projects: Project[], role: Role, personId: string) {
  const projectIds = new Set(accessibleProjects(projects, role, personId).map(project => project.id));
  return tasks.filter(task => !task.archived && taskAccess(task, role, personId, projectIds));
}

export function filterTasks(tasks: Task[], filters: Filters, sort: typeof sortChoices[number], today = localDay()) {
  const query = filters.search.trim().toLowerCase();
  const end = new Date(today + "T12:00:00");
  end.setDate(end.getDate() + 7);
  const weekEnd = localDay(end);
  return tasks.filter(task => {
    if (query && !(task.title + " " + task.description).toLowerCase().includes(query)) return false;
    if (filters.assignee && task.assigneeId !== filters.assignee) return false;
    if (filters.project && filters.project !== task.projectId) return false;
    if (filters.priority && filters.priority !== task.priority) return false;
    if (filters.status && filters.status !== task.status) return false;
    if (filters.deadline === "Overdue") return isOverdue(task, today);
    if (filters.deadline === "Due today") return task.dueDate === today && task.status !== "Done";
    if (filters.deadline === "Next 7 days") return task.dueDate >= today && task.dueDate <= weekEnd && task.status !== "Done";
    return true;
  }).sort((a, b) => {
    if (sort === "Title A–Z") return a.title.localeCompare(b.title);
    if (sort === "Highest priority") {
      const order = taskPriorities.indexOf(a.priority) - taskPriorities.indexOf(b.priority);
      if (order) return order;
    }
    return a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title);
  });
}
