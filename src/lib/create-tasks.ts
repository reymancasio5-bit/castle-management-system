import type { Activity, Attachment, Command, Notification, Task, Workspace } from "./domain";
import { initializeRow } from "./board-operations";

export type NewTask = {
  command: Extract<Command, { type: "createTask" }>;
  actorId: string;
  boardSource?: Task["boardSource"];
  itemAttachments?: Attachment[];
};

// Both manual and automated assignments use the same records. Callers validate
// their own inputs and permissions first. Prepend once for a bulk board edit.
export function createTasks(state: Workspace, assignments: NewTask[], now: string) {
  if (!assignments.length) return;
  const tasks: Task[] = [];
  const activity: Activity[] = [];
  const notifications: Notification[] = [];
  for (const { command, actorId, boardSource, itemAttachments } of assignments) {
    const { input } = command;
    const task: Task = {
      ...input, id: crypto.randomUUID(), createdAt: now, updatedAt: now,
      ...(input.projectId === null ? { standaloneOwnerId: actorId } : {}),
      attachments: [], comments: [], activity: [], submissions: [], completedAt: input.status === "Done" ? now : undefined,
      subtasks: (command.subtasks ?? []).map(title => ({ id: crypto.randomUUID(), title, done: false })),
    };
    if (itemAttachments) task.itemAttachments = itemAttachments;
    if (boardSource) task.boardSource = boardSource;
    initializeRow(state.boards.tasks, task.id, command);
    const link = { taskId: task.id, projectId: task.projectId ?? undefined, createdAt: now };
    const entry = {
      ...link, id: crypto.randomUUID(), actorId,
      text: (boardSource ? "Automation created “" : "Created “") + task.title + "”.",
    };
    task.activity.push(entry);
    tasks.push(task);
    activity.push(entry);
    notifications.push({
      ...link, id: crypto.randomUUID(), recipientId: task.assigneeId, kind: "Assignment", read: false,
      title: "You have a new assignment", body: task.title,
    });
  }
  state.tasks = tasks.reverse().concat(state.tasks);
  state.activity = activity.reverse().concat(state.activity);
  state.notifications = notifications.reverse().concat(state.notifications);
}
