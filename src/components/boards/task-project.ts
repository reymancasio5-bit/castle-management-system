import type { Role, Task } from "@/lib/domain";

// An empty board filter means "All projects". A task's empty select means null.
export const noProjectFilter = "__no_project__";

export function defaultProjectId(projects: {id:string}[], requested?: string | null) {
  if (requested === null || requested === noProjectFilter) return null;
  return requested && projects.some(project => project.id === requested)
    ? requested : projects[0]?.id ?? null;
}

export function projectChoices(task: Task | undefined, role: Role, personId: string) {
  return {
    locked: role === "Employee" && task?.projectId === null && task.standaloneOwnerId !== personId,
    canDetach: role !== "Employee" || !task?.projectId,
  };
}
