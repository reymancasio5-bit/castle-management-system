import type { Activity, Attachment, BoardName, Comment, Employee, Task, Workspace } from "@/lib/domain";
import { hasPage, pageRole } from "@/lib/page-access";
import { standaloneTaskAccess } from "@/lib/task-access";
import { readAttachments } from "@/lib/workspace-lists";
import { accessibleProjects, memberTasks, projectAccess } from "./work-logic";

export type Update = Comment & { title?: string; replies: Comment[] };
type FeedFile = Attachment & { source: "Updates" | "Board" };
export type Feed = {
  board: BoardName; rowId: string; title: string; owner?: Employee; members: Employee[]; task?: Task;
  updates: Update[]; activity: Activity[]; files: FeedFile[]; discussionLink?: boolean;
};

export function updatesHash(board: BoardName, rowId: string, updateId?: string) {
  return "#castle/" + (board === "projects" ? "projects" : "work") + "/updates/" +
    encodeURIComponent(rowId) + (updateId ? "/" + encodeURIComponent(updateId) : "");
}

export function linkedUpdates(hash: string) {
  const parts = /^castle\/(projects|work)\/updates\/([^/]+)(?:\/([^/]+))?$/.exec(hash);
  if (!parts) return;
  try {
    const board: BoardName = parts[1] === "projects" ? "projects" : "tasks";
    return { board, rowId: decodeURIComponent(parts[2]), updateId: parts[3] && decodeURIComponent(parts[3]) };
  } catch { return; }
}

export function updateFeed(workspace: Workspace, viewer: Employee, board: BoardName, rowId: string): Feed | undefined {
  const page = board === "tasks" ? "work" : "discussions";
  if (!hasPage(viewer, page)) return;
  const tasks = memberTasks(workspace.tasks, workspace.projects, viewer);
  const task = board === "tasks" ? tasks.find(t => t.id === rowId) : undefined;
  if (board === "tasks" && !task) return;
  const projects = accessibleProjects(workspace.projects, pageRole(viewer,page), viewer.id);
  const project = projects.find(p => p.id === (task ? task.projectId : rowId));
  const title = task?.title ?? project?.name;
  if (!title || (!project && task?.projectId !== null)) return;
  const members = workspace.employees.filter(p => {
    if (!hasPage(p,page)) return false;
    const role = pageRole(p,page);
    if (task?.projectId === null) return standaloneTaskAccess(task, role, p.id);
    return project && (project.ownerId === p.id || project.memberIds.includes(p.id) || role === "Administrator") &&
      (!task || role !== "Employee" || p.id === task.assigneeId);
  });
  const discussionLink = !!project && !task && !projectAccess(project,viewer,"projects");
  const owner = members.find(p => p.id === (task?.assigneeId ?? project?.ownerId));
  const taskIds = new Set(tasks.map(t => t.id));
  const projectIds = new Set(projects.map(p => p.id));
  const activity = task ? task.activity.filter(e => !e.projectId || projectIds.has(e.projectId))
    : workspace.activity.filter(e => e.projectId === rowId && (!e.taskId || taskIds.has(e.taskId)));
  let updates: Update[];
  if (task) {
    const replies = new Map<string, Comment[]>();
    for (const comment of task.comments) {
      if (comment.parentId) {
        const group = replies.get(comment.parentId) ?? [];
        group.push(comment);
        replies.set(comment.parentId, group);
      }
    }
    updates = task.comments.filter(c => !c.parentId).reverse().map(c => ({ ...c, replies: replies.get(c.id) ?? [] }));
  } else {
    updates = workspace.threads.filter(t => t.projectId === rowId).map(t => ({
      ...t, title: t.inlineUpdate ? undefined : t.title, replies: t.comments,
    }));
  }
  updates.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const files: FeedFile[] = updates.flatMap(u => [u, ...u.replies])
    .flatMap(item => item.attachments ?? [])
    .map(file => ({ ...file, source: "Updates" }));
  for (const file of task?.attachments ?? []) files.push({ ...file, source: "Board" });
  files.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const data = workspace.boards[board];
  for (const column of data.columns.filter(c => c.type === "files" && !discussionLink)) {
    for (const entry of readAttachments(data.cells[rowId]?.[column.id] ?? "")) {
      files.push({ id:entry.key, name:entry.name, size:column.name, createdAt:"", downloadable:true, source:"Board" });
    }
  }
  return { board, rowId, title, owner, members, updates, files, activity, task, discussionLink };
}

