import { CastleError, type Command, type Employee, type Project, type StandaloneBoard, type StandaloneRow, type Task } from "./domain";
import { hasPage, pageRole, type PageId } from "./page-access";
import { taskAccess } from "./task-access";
import { canonicalTeam } from "./teams";

type Viewer = Pick<Employee, "id" | "role" | "team" | "accessStatus" | "pageAccess">;
type ProjectLink = Pick<Project, "id" | "ownerId" | "memberIds" | "archived">;
type TaskLink = Pick<Task, "id" | "projectId" | "assigneeId" | "standaloneOwnerId" | "archived">;

export function projectAccess(actor: Pick<Employee, "id" | "role">, project: Pick<Project, "ownerId" | "memberIds">) {
  return actor.role === "Administrator" || project.ownerId === actor.id || project.memberIds.includes(actor.id);
}

// Project membership is shared, but a grant for one page must never turn into a
// grant on another.
export function canUseProject(person: Viewer, page: "work" | "projects", project: ProjectLink) {
  return hasPage(person, page) && projectAccess({ id:person.id, role:pageRole(person, page) }, project);
}

export function canManageMistake(viewer: Viewer, memberId: string, team: string) {
  if (!hasPage(viewer, "dashboard")) return false;
  const role = pageRole(viewer, "dashboard");
  return role === "Administrator" || (role === "Employee"
    ? viewer.id === memberId : canonicalTeam(viewer.team) === canonicalTeam(team));
}

type BoardLink = Pick<StandaloneBoard,"id"> & { rows: Pick<StandaloneRow,"id"|"archived">[] };

export function workScope(viewer: Viewer, projects: ProjectLink[], tasks: TaskLink[], boards: BoardLink[] = []) {
  const projectIds = (page: "work" | "projects") =>
    new Set(projects.filter(p => !p.archived && canUseProject(viewer, page, p)).map(p => p.id));
  const projectRows = projectIds("projects");
  const taskProjects = projectIds("work");
  const workRole = pageRole(viewer, "work");
  const work = hasPage(viewer, "work");
  const allowedTask = (t: TaskLink) => work && (workRole !== "Employee" || !t.archived) &&
    taskAccess(t, workRole, viewer.id, taskProjects);
  const taskRows = new Set(tasks.filter(t => !t.archived && allowedTask(t)).map(t => t.id));

  // A task can move. Both the original project on the event and the current
  // task must still be accessible.
  const visibleRows = new Map<string, Set<string>>();
  function canRead(item: { projectId?: string | null; taskId?: string | null; kind?: string; text?: string; discussionId?: string;
    boardId?: string | null; rowId?: string | null; listingId?: string | null }) {
    if (item.listingId && !hasPage(viewer, "onboarding")) return false;
    if (item.boardId) {
      let rows = visibleRows.get(item.boardId);
      if (!rows) {
        const board = boards.find(b=>b.id===item.boardId);
        if (!board || !hasPage(viewer,"board")) return false;
        rows = new Set(board.rows.filter(r=>!r.archived).map(r=>r.id));
        visibleRows.set(board.id,rows);
      }
      return !!item.rowId && rows.has(item.rowId);
    }
    if (item.taskId) return taskRows.has(item.taskId) && (!item.projectId || taskProjects.has(item.projectId));
    if (item.projectId) return projectRows.has(item.projectId);
    return true;
  }
  return { projectRows, taskProjects, allowedTask, taskRows, canRead };
}

function commandPage(command: Command): PageId | undefined {
  if ("board" in command) {
    if (command.board === "standalone") return "board";
    if (command.board === "tasks") return "work";
    return "projects";
  }
  if ("taskId" in command || command.type === "createTask" || command.type === "deleteTasks") return "work";
  switch (command.type) {
    case "createProject": case "updateProject": case "deleteProjects": return "projects";
    case "createThread": case "replyThread": return "projects";
    case "createMistake": case "updateMistake": case "deleteMistake": return "dashboard";
    case "createBoard": case "changeBoard": case "importBoard": case "editBoardItem":
    case "addBoardItem": case "renameBoard": return "board";
    case "inviteUser": case "acceptInvitation": case "revokeInvitation": case "updateSettings":
    case "setMemberTeam": case "setMemberRole": case "grantAdministrator": case "revokeAdministrator":
    case "setPageAccess": case "deactivateMember":
    case "reactivateMember": case "removeMember": case "deleteMember": case "reassignWork":
    case "readNotification": case "unreadNotification": case "readAll": return;
    default: {
      command satisfies never;
      throw new CastleError("Unsupported command.", "INVALID_COMMAND");
    }
  }
}

// Only use the effective role for the requested operation. Administrative
// commands and board ownership checks always use the actual account.
export function commandActor(viewer: Employee, command: Command): Employee {
  const page = commandPage(command);
  if (!page) return viewer;
  if (!hasPage(viewer, page)) throw new CastleError("You don’t have access to this page.", "FORBIDDEN", 403);
  if (page === "board") return viewer;
  const role = pageRole(viewer, page);
  return role === viewer.role ? viewer : { ...viewer, role };
}
