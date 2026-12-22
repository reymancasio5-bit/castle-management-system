import type { Role, Task } from "./domain";

type TaskAccessFields = Pick<Task, "projectId" | "assigneeId" | "standaloneOwnerId">;

/** A standalone task has no shared project membership. Check its participants directly. */
export function standaloneTaskAccess(task: TaskAccessFields, role: Role, personId: string): boolean {
  return task.projectId === null && (
    role === "Administrator" || task.assigneeId === personId ||
    (role === "Manager" && task.standaloneOwnerId === personId)
  );
}

export function taskAccess(task: TaskAccessFields, role: Role, personId: string, activeProjects: ReadonlySet<string>): boolean {
  return task.projectId === null
    ? standaloneTaskAccess(task, role, personId)
    : activeProjects.has(task.projectId) && (role !== "Employee" || task.assigneeId === personId);
}
