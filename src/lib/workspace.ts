import {
  CastleError, commandSchema, defaultBoards, type Attachment, type BoardData, type BoardName,
  type Command, type Employee, type Workspace,
} from "./domain";
import { applyChange, setViewer } from "./workspace-commands";
import { visibleStandaloneBoards } from "./board-import";
import { boardAutomations, pendingAssigneeName } from "./board-automations";
import { packList, readList } from "./workspace-lists";
import { canManageMistake, canUseProject, commandActor, workScope } from "./work-access";
import { hasPage, pageRole } from "./page-access";
import { isActiveMember } from "./teams";

export { acceptVerifiedInvitation } from "./workspace-commands";

function member(state: Workspace, viewerId: string) {
  const viewer = state.employees.find(person => person.id === viewerId);
  if (viewer && !isActiveMember(viewer)) throw new CastleError("Sign in to open Castle.", "SIGN_IN_REQUIRED", 401);
  if (!viewer) throw new CastleError("Sign in to open this workspace.", "UNAUTHENTICATED", 401);
  return viewer;
}

function visibility(state: Workspace, viewer: Employee) {
  const access = workScope(viewer, state.projects, state.tasks, state.boards.standalone);
  const enabled = { tasks: hasPage(viewer, "work"), projects: hasPage(viewer, "projects") };
  const management = {
    tasks: enabled.tasks && pageRole(viewer, "work") !== "Employee",
    projects: enabled.projects && pageRole(viewer, "projects") !== "Employee",
  };
  const projects = state.projects.filter(p => canUseProject(viewer, "projects", p) && (management.projects || !p.archived));
  // A task can belong to a project outside this member's Projects
  // page. Return the reference needed by the picker, never its board or history.
  const projectList = state.projects.flatMap(project => {
    const { id, name, ownerId, memberIds, targetDate, color } = project;
    if (access.projectRows.has(id) || (project.archived && management.projects && canUseProject(viewer, "projects", project))) {
      return [project];
    }
    if (!access.taskProjects.has(id)) return [];
    return [{ id, name, description:"", ownerId, memberIds, targetDate, color }];
  });
  const tasks = state.tasks.filter(access.allowedTask);
  const directory = hasPage(viewer, "team") || management.tasks || management.projects;
  const teammates = directory
    ? new Set(state.employees.map(person => person.id))
    : new Set([viewer.id, ...projectList.flatMap(p => [p.ownerId, ...p.memberIds])]);
  if (!directory) {
    const owners = new Set(tasks.filter(t => t.projectId === null).map(t => t.standaloneOwnerId));
    for (const person of state.employees) {
      if (person.role !== "Employee" && owners.has(person.id)) teammates.add(person.id);
    }
  }
  const active = { tasks: access.taskRows, projects: access.projectRows, teammates };
  return { projects, projectList, tasks, active, enabled, management, canRead:access.canRead, projectRows:access.projectRows };
}

type Scope = ReturnType<typeof visibility>;

// Connections, mirrored rows and dependencies can point outside the visible board.
// Use the same policy for values received on writes and existing cells on reads.
function visibleValue(
  kind: BoardName, board: BoardData, type: string, value: string, active: Scope["active"],
): string {
  if (!value) return "";
  const related = kind === "tasks" ? active.projects : active.tasks;
  if (type === "mirror") {
    const [source] = readList(value);
    return related.has(source) || board.columns.some(c => c.id === source && c.type === "connect") ? value : "";
  }
  const allowed = type === "connect" ? related : type === "dependencies" ? active[kind]
    : type === "people" || type === "vote" ? active.teammates : undefined;
  if (!allowed) return value;
  const ids = readList(value);
  const visible = ids.filter(id => allowed.has(id));
  return visible.length === ids.length ? value : packList(visible);
}

function scopedBoard(kind: BoardName, board: BoardData, scope: Scope): BoardData {
  if (!scope.enabled[kind]) return defaultBoards()[kind];
  const rows = new Set(scope[kind].map(row => row.id));
  const columns = new Map(board.columns.filter(c => !c.builtin).map(c => [c.id, c.type]));
  const cells: BoardData["cells"] = {};
  for (const [rowId, values] of Object.entries(board.cells)) {
    if (!rows.has(rowId)) continue;
    for (const [id, value] of Object.entries(values)) {
      const type = columns.get(id);
      if (!type) continue;
      const visible = visibleValue(kind, board, type, value, scope.active);
      if (visible) (cells[rowId] ??= {})[id] = visible;
    }
  }
  // A cell with only attachments has no text entry. Filter its metadata by
  // the same row and active column rules, independently of board.cells.
  const cellAttachments: NonNullable<BoardData["cellAttachments"]> = {};
  for (const [rowId, values] of Object.entries(board.cellAttachments ?? {})) {
    if (!rows.has(rowId)) continue;
    for (const [id, files] of Object.entries(values)) {
      if (columns.has(id)) (cellAttachments[rowId] ??= {})[id] = files;
    }
  }
  return {
    columns: board.columns, variants: board.variants, groups: board.groups, rules: scope.management[kind] ? board.rules : [],
    cells, order: board.order.filter(id => rows.has(id)),
    ...(Object.keys(cellAttachments).length ? { cellAttachments } : {}),
    membership: Object.fromEntries(Object.entries(board.membership).filter(([id]) => rows.has(id))),
  };
}

/** The only snapshot sent to a signed-in member. The stored viewerId never grants access. */
export function scopedWorkspace(state: Workspace, viewerId: string): Workspace {
  const viewer = member(state, viewerId);
  const scope = visibility(state, viewer);
  const boards = visibleStandaloneBoards(state, viewer);
  const mistakes = state.mistakes.filter(m => canManageMistake(viewer, m.memberId, m.team));
  const mistakeMembers = new Set(mistakes.map(m => m.memberId));
  const employees = state.employees.filter(p => scope.active.teammates.has(p.id) || mistakeMembers.has(p.id) ||
    (isActiveMember(p) && canManageMistake(viewer, p.id, p.team))).map(person => {
    if (person.id === viewerId) return person;
    const profile = { ...person };
    delete profile.emailNotifications;
    delete profile.desktopNotifications;
    if (viewer.role !== "Administrator") {
      delete profile.pageAccess;
      delete profile.roleBeforeAdmin;
    }
    return profile;
  });
  // Board collaboration needs display names even when the directory is unavailable.
  const boardMembers = boards?.length ? state.employees.filter(person => hasPage(person, "board")) : [];
  const boardIds = new Set(boardMembers.map(person => person.id));
  const profiles = new Set(employees.map(person => person.id));
  const boardParticipants = boardMembers.filter(person => !profiles.has(person.id))
    .map(({ id, name, initials }) => ({ id, name, initials }));
  // Changes in team membership must not reveal unrelated accounts via old likes or read receipts.
  const feedbackFor = (allowed: Set<string>) => <T extends { likedBy?: string[]; seenBy?: string[] }>(post: T): T => {
    if (!post.likedBy && !post.seenBy) return post;
    const visible = { ...post };
    if (post.likedBy) visible.likedBy = post.likedBy.filter(id => allowed.has(id));
    if (post.seenBy) visible.seenBy = post.seenBy.filter(id => allowed.has(id));
    return visible;
  };
  const visibleFeedback = feedbackFor(scope.active.teammates);
  const boardFeedback = feedbackFor(boardIds);
  const pending = new Map<string, string>();
  const standalone = boards?.map(board => {
    const visible = { ...board, rows: board.rows.map(row =>
      row.updates?.length ? { ...row, updates: row.updates.map(boardFeedback) } : row) };
    if (scope.management.tasks) {
      const rules = boardAutomations(board, state);
      if (rules) visible.automations = rules;
      for (const { action } of rules ?? []) {
        if (action.kind !== "task") continue;
        const name = pendingAssigneeName(action.recipientId, state);
        if (name) pending.set(action.recipientId, name);
      }
    } else {
      delete visible.automations;
      delete visible.queuedTasks;
    }
    return visible;
  });
  const result: Workspace = {
    viewerId, employees, settings: { ...state.settings },
    ...(standalone?.length ? { boardMentionIds: [...boardIds] } : {}),
    ...(standalone?.length && scope.management.tasks
      ? { taskAssigneeIds: state.employees.filter(p => hasPage(p, "work")).map(p => p.id) } : {}),
    ...(pending.size ? { pendingTaskAssignees: Array.from(pending, ([id, name]) => ({ id, name })) } : {}),
    ...(boardParticipants.length ? { boardParticipants } : {}),
    invitations: viewer.role === "Administrator" ? state.invitations : [],
    projects: scope.projectList,
    tasks: scope.tasks.map(task => {
      const visible = { ...task, comments: task.comments.map(visibleFeedback), activity: task.activity.filter(scope.canRead) };
      if (task.boardSource && !scope.canRead(task.boardSource)) delete visible.boardSource;
      return visible;
    }),
    mistakes,
    threads: state.threads.filter(t => scope.projectRows.has(t.projectId)).map(visibleFeedback),
    notifications: state.notifications.filter(n => n.recipientId === viewerId && scope.canRead(n)),
    // Workspace-wide deletion totals have no surviving project to scope them to.
    activity: state.activity.filter(entry => entry.projectId || entry.taskId
      ? scope.canRead(entry) : viewer.role === "Administrator" || entry.actorId === viewer.id),
    boards: {
      ...(standalone?.length ? { standalone } : {}),
      projects: scopedBoard("projects", state.boards.projects, scope),
      tasks: scopedBoard("tasks", state.boards.tasks, scope),
    },
  };
  setViewer(result, viewer);
  return result;
}

function checkCellInput(
  state: Workspace, viewer: Employee, kind: BoardName, cells: Record<string, string>, rowId?: string,
) {
  const board = state.boards[kind];
  const { active } = visibility(state, viewer);
  for (const [id, value] of Object.entries(cells)) {
    const column = board.columns.find(c => c.id === id);
    if (!column || column.builtin) continue; // The shared command handler rejects these.
    if (visibleValue(kind, board, column.type, value, active) !== value) {
      throw new CastleError("Choose a visible item for this column.", "INVALID_REFERENCE", 403);
    }
    if (column.type === "vote") {
      const previous = readList(rowId ? board.cells[rowId]?.[id] ?? "" : "");
      const next = readList(value);
      const others = previous.filter(v => v !== viewer.id);
      const visibleOthers = new Set(others.filter(v => active.teammates.has(v)));
      if (new Set(next).size !== next.length || next.some(v => v !== viewer.id && !visibleOthers.delete(v)) || visibleOthers.size) {
        throw new CastleError("You can only change your own vote.", "FORBIDDEN", 403);
      }
      cells[id] = packList(next.includes(viewer.id) ? [...others, viewer.id] : others);
    }
  }
}

/** Return the full state for persistence. Always project it with scopedWorkspace before responding. */
export function applyWorkspaceCommand(
  state: Workspace, viewerId: string, value: Command, uploads?: Pick<Attachment, "id" | "name" | "size">[],
): Workspace {
  const viewer = member(state, viewerId);
  const parsed = commandSchema.safeParse(value);
  if (!parsed.success) throw new CastleError(parsed.error.issues[0].message, "VALIDATION_ERROR");
  const command = parsed.data;
  if ("demoActorId" in command) throw new CastleError("An API command cannot select its acting user.", "INVALID_ACTOR");
  if ("demoFiles" in command) throw new CastleError("Upload files using the attachment picker.", "DEMO_ONLY");
  // Reject disabled pages before looking up column IDs, values or linked rows.
  commandActor(viewer, command);
  if (command.type === "acceptInvitation") {
    throw new CastleError("Use the invitation link to join this workspace.", "INVITATION_TOKEN_REQUIRED", 403);
  }
  if (command.type === "updateSettings" && command.input.email && command.input.email !== viewer.email) {
    throw new CastleError("You cannot change the sign-in email from your profile.", "EMAIL_CHANGE_REQUIRES_VERIFICATION", 403);
  }
  if (command.type === "setBoardCell") {
    const cells = { [command.columnId]: command.value };
    checkCellInput(state, viewer, command.board, cells, command.rowId);
    command.value = cells[command.columnId];
  } else if ((command.type === "createProject" || command.type === "createTask") && command.cells) {
    checkCellInput(state, viewer, command.type === "createTask" ? "tasks" : "projects", command.cells);
  } else if (command.type === "setBoardColumns") {
    // Retyping a reference column as plain text would bypass row visibility checks.
    const previous = new Map(state.boards[command.board].columns.map(c => [c.id, c.type]));
    if (command.columns.some(c => previous.has(c.id) && previous.get(c.id) !== c.type)) {
      throw new CastleError("Use Change column type from the column menu.", "INVALID_COLUMN_TYPE");
    }
  }
  return applyChange(state, viewerId, command, "api", uploads);
}
