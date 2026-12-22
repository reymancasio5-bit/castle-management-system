import type { Role, Task } from "./domain";

/** A standalone task has no shared project membership. Check its participants directly. */
export function standaloneTaskAccess(task: Task, role: Role, personId: string): boolean {
  return task.projectId === null && (
    role === "Administrator" || task.assigneeId === personId ||
    (role === "Manager" && task.standaloneOwnerId === personId)
  );
}

export function taskAccess(task: Task, role: Role, personId: string, activeProjects: ReadonlySet<string>): boolean {
  return task.projectId === null
    ? standaloneTaskAccess(task, role, personId)
    : activeProjects.has(task.projectId) && (role !== "Employee" || task.assigneeId === personId);
}
