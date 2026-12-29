import type { Activity, Attachment, BoardName, Comment, Employee, Task, Workspace } from "@/lib/domain";
import { standaloneUpdateId } from "@/lib/domain";
import { hasPage, pageRole } from "@/lib/page-access";
import { standaloneTaskAccess } from "@/lib/task-access";
import { readAttachments } from "@/lib/workspace-lists";
import { accessibleProjects, memberTasks } from "./work-logic";

// Imported messages may lack a Castle account and a publication date.
type FeedComment = Omit<Comment, "authorId" | "createdAt"> & {
  authorId?: string; authorName?: string; createdAt?: string;
};
export type Update = FeedComment & { title?: string; replies: FeedComment[] };
type FeedFile = Attachment & { source: "Updates" | "Board" };
export type UpdateTarget = { board: BoardName | "standalone"; boardId?: string; rowId: string };
export type FeedMember = Pick<Employee, "id" | "name" | "initials" | "accessStatus">;
export type Feed = UpdateTarget & {
  title: string; owner?: FeedMember; members: FeedMember[]; task?: Task;
  updates: Update[]; activity: Activity[]; files: FeedFile[];
};

export function updateTarget({ board, boardId, rowId }: UpdateTarget) {
  if (board === "standalone") {
    if (!boardId) throw new Error("Choose a board to post an update.");
    return { board, boardId, rowId } as const;
  }
  return { board, rowId } as const;
}

export function updatesHash(board: UpdateTarget["board"], rowId: string, updateId?: string, boardId?: string) {
  const path = board === "standalone" ? "board/" + encodeURIComponent(boardId ?? "") : board === "projects" ? "projects" : "work";
  return "#castle/" + path + "/updates/" +
    encodeURIComponent(rowId) + (updateId ? "/" + encodeURIComponent(updateId) : "");
}

export function linkedBoardUpdates(hash: string) {
  const parts = /^castle\/board\/([^/]+)\/updates\/([^/]+)(?:\/([^/]+))?$/.exec(hash);
  if (!parts) return;
  try {
    return {
      boardId: decodeURIComponent(parts[1]), rowId: decodeURIComponent(parts[2]),
      updateId: parts[3] && decodeURIComponent(parts[3]),
    };
  } catch { return; }
}

export function linkedUpdates(hash: string) {
  const parts = /^castle\/(projects|work)\/updates\/([^/]+)(?:\/([^/]+))?$/.exec(hash);
  if (!parts) return;
  try {
    const board: BoardName = parts[1] === "projects" ? "projects" : "tasks";
    return { board, rowId: decodeURIComponent(parts[2]), updateId: parts[3] && decodeURIComponent(parts[3]) };
  } catch { return; }
}

function threadedUpdates(comments: FeedComment[]): Update[] {
  const replies = new Map<string, FeedComment[]>();
  for (const comment of comments) {
    if (!comment.parentId) continue;
    const group = replies.get(comment.parentId) ?? [];
    group.push(comment);
    replies.set(comment.parentId, group);
  }
  return comments.filter(c => !c.parentId).reverse().map(c => ({ ...c, replies: replies.get(c.id) ?? [] }));
}

function updateFiles(updates: Update[]): FeedFile[] {
  return updates.flatMap(u => [u, ...u.replies])
    .flatMap(item => item.attachments ?? [])
    .map(file => ({ ...file, source: "Updates" }));
}

export function standaloneFeed(workspace: Workspace, viewer: Employee, boardId: string, rowId: string): Feed | undefined {
  const source = workspace.boards.standalone?.find(item => item.id === boardId);
  if (!source || !hasPage(viewer,"board")) return;
  const row = source.rows.find(item => item.id === rowId && !item.archived);
  if (!row) return;
  const eligible = workspace.boardMentionIds && new Set(workspace.boardMentionIds);
  const members: FeedMember[] = workspace.employees.filter(person =>
    (!eligible || eligible.has(person.id)) && hasPage(person,"board"));
  for (const person of workspace.boardParticipants ?? []) {
    if (eligible?.has(person.id)) members.push(person);
  }
  const owner = members.find(person => person.id === source.ownerId);
  // Resolve the append-only source indexes before sorting posts or grouping replies.
  const entries = row.updates ?? [];
  const key = (index:number) => standaloneUpdateId(entries[index], index);
  const updates = threadedUpdates(entries.map((entry,index) => ({
    ...entry, id:key(index), parentId:entry.parentIndex === undefined ? undefined : key(entry.parentIndex),
  })));
  const files = updateFiles(updates);
  for (const file of row.itemAttachments ?? []) files.push({ ...file, source: "Board" });
  files.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  return { board:"standalone", boardId, rowId, title:row.cells.name, owner, members, updates, files, activity:row.activity ?? [] };
}

export function updateFeed(workspace: Workspace, viewer: Employee, board: BoardName, rowId: string): Feed | undefined {
  const page = board === "tasks" ? "work" : "projects";
  if (!hasPage(viewer, page)) return;
  const task = board === "tasks" ? memberTasks(workspace.tasks, workspace.projects, viewer).find(t => t.id === rowId) : undefined;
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
  const owner = members.find(p => p.id === (task?.assigneeId ?? project?.ownerId));
  const projectIds = new Set(projects.map(p => p.id));
  const activity = task ? task.activity.filter(e => !e.projectId || projectIds.has(e.projectId))
    : workspace.activity.filter(e => e.projectId === rowId && !e.taskId);
  let updates: Update[];
  if (task) {
    updates = threadedUpdates(task.comments);
  } else {
    updates = workspace.threads.filter(t => t.projectId === rowId).map(t => ({
      ...t, title: t.inlineUpdate ? undefined : t.title, replies: t.comments,
    }));
  }
  updates.sort((a,b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  const files = updateFiles(updates);
  for (const file of task?.attachments ?? []) files.push({ ...file, source: "Board" });
  const item = task ?? project;
  for (const file of item?.itemAttachments ?? []) files.push({ ...file, source: "Board" });
  for (const submission of task?.submissions ?? []) {
    for (const file of submission.attachments ?? []) files.push({ ...file, source: "Board" });
  }
  const data = workspace.boards[board];
  for (const column of data.columns) {
    for (const file of data.cellAttachments?.[rowId]?.[column.id] ?? []) files.push({ ...file, source: "Board" });
    if (column.type !== "files") continue;
    for (const entry of readAttachments(data.cells[rowId]?.[column.id] ?? "")) {
      files.push({ id:entry.key, name:entry.name, size:column.name, createdAt:"", downloadable:true, source:"Board" });
    }
  }
  files.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  return { board, rowId, title, owner, members, updates, files, activity, task };
}

