import { CastleError, type Command, type Employee, type Project, type Task } from "./domain";
import { hasPage, pageRole, type PageId } from "./page-access";
import { taskAccess } from "./task-access";

type Viewer = Pick<Employee, "id" | "role" | "team" | "accessStatus" | "pageAccess">;
type ProjectLink = Pick<Project, "id" | "ownerId" | "memberIds" | "archived">;
type TaskLink = Pick<Task, "id" | "projectId" | "assigneeId" | "standaloneOwnerId" | "archived">;

export function projectAccess(actor: Pick<Employee, "id" | "role">, project: Pick<Project, "ownerId" | "memberIds">) {
  return actor.role === "Administrator" || project.ownerId === actor.id || project.memberIds.includes(actor.id);
}

// Project membership is shared, but a grant for one page must never turn into a
// grant on another. In particular, Discussion posts are also the project's updates.
export function canUseProject(person: Viewer, page: "work" | "projects" | "discussions", project: ProjectLink) {
  return hasPage(person, page) && projectAccess({ id:person.id, role:pageRole(person, page) }, project);
}

export function workScope(viewer: Viewer, projects: ProjectLink[], tasks: TaskLink[]) {
  const projectIds = (page: "work" | "projects" | "discussions") =>
    new Set(projects.filter(p => !p.archived && canUseProject(viewer, page, p)).map(p => p.id));
  const projectRows = projectIds("projects");
  const discussions = projectIds("discussions");
  const taskProjects = projectIds("work");
  const workRole = pageRole(viewer, "work");
  const work = hasPage(viewer, "work");
  const allowedTask = (t: TaskLink) => work && (workRole !== "Employee" || !t.archived) &&
    taskAccess(t, workRole, viewer.id, taskProjects);
  const taskRows = new Set(tasks.filter(t => !t.archived && allowedTask(t)).map(t => t.id));

  // A task can move. Both the original project on the event and the current
  // task must still be accessible. A project mention refers to a discussion.
  function canRead(item: { projectId?: string | null; taskId?: string | null; kind?: string; text?: string; discussionId?: string }) {
    if (item.taskId) return taskRows.has(item.taskId) && (!item.projectId || taskProjects.has(item.projectId));
    if (item.projectId) {
      // Old discussion activity predates discussionId and embeds a subject or
      // excerpt in the text. Treat both existing templates as discussion data.
      const legacy = item.text && /^(Started |Replied to )/.test(item.text);
      const discussion = item.kind === "Mention" || item.discussionId || legacy;
      return (discussion ? discussions : projectRows).has(item.projectId);
    }
    return true;
  }
  return { projectRows, taskProjects, discussions, allowedTask, taskRows, canRead };
}

function commandPage(command: Command): PageId | undefined {
  if ("board" in command) {
    if (command.board === "tasks") return "work";
    return command.type === "postUpdate" || command.type === "toggleUpdateLike" || command.type === "seeUpdates"
      ? "discussions" : "projects";
  }
  if ("taskId" in command || command.type === "createTask" || command.type === "deleteTasks") return "work";
  switch (command.type) {
    case "createProject": case "updateProject": case "deleteProjects": return "projects";
    case "createThread": case "replyThread": return "discussions";
    case "createMistake": case "updateMistake": case "deleteMistake": return "dashboard";
    case "importBoard": case "editBoardItem": case "addBoardItem": case "renameBoard": return "board";
    case "inviteUser": case "acceptInvitation": case "revokeInvitation": case "updateSettings":
    case "setMemberTeam": case "setMemberRole": case "grantAdministrator": case "revokeAdministrator":
    case "setPageAccess": case "deactivateMember":
    case "reactivateMember": case "removeMember": case "reassignWork":
    case "readNotification": case "unreadNotification": case "readAll": return;
    default: {
      command satisfies never;
      throw new CastleError("Unsupported command.", "INVALID_COMMAND");
    }
  }
}

// Only use the effective role for the requested operation. Administrative
// commands and private board ownership checks always use the actual account.
export function commandActor(viewer: Employee, command: Command): Employee {
  const page = commandPage(command);
  if (!page) return viewer;
  if (!hasPage(viewer, page)) throw new CastleError("You don’t have access to this page.", "FORBIDDEN", 403);
  if (page === "board") return viewer;
  const role = pageRole(viewer, page);
  return role === viewer.role ? viewer : { ...viewer, role };
}
