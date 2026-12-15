import {
  CastleError, commandSchema, workspaceSchema,
  type Activity, type Attachment, type CastleApi, type Command, type Employee,
  type MistakeInput, type Notification, type Project, type Task, type TaskInput, type Workspace,
} from "./domain";
import { applyStatusRules, copyRow, duplicateColumn, initializeRow, moveRows, setCell, setColumns, setGroups } from "./board-operations";

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new CastleError(`${label} could not be found.`, "NOT_FOUND", 404);
  return value;
}
function permit(condition: boolean) {
  if (!condition) throw new CastleError("Your current demo role cannot make this change.", "FORBIDDEN", 403);
}
function projectAccess(actor: Employee, project: Project) {
  return actor.role === "Administrator" || project.ownerId === actor.id || project.memberIds.includes(actor.id);
}
function setViewer(state: Workspace, person: Employee) {
  state.viewerId = person.id;
  Object.assign(state.settings, {
    displayName: person.name, email: person.email,
    emailNotifications: person.emailNotifications ?? true,
    desktopNotifications: person.desktopNotifications ?? false,
  });
}

/** Pure copy-on-write demo transaction. Any failed validation discards the entire change. */
export function applyCommand(previous: Workspace, value: Command, actorId = previous.viewerId): Workspace {
  const command = commandSchema.parse(value);
  const state = structuredClone(previous);
  const actor = required(state.employees.find((e) => e.id === (("demoActorId" in command && command.demoActorId) || actorId)), "Demo viewer");
  const now = new Date().toISOString();
  const uid = () => crypto.randomUUID();
  const file = (name: string): Attachment => ({ id: uid(), name, size: "Demo attachment", createdAt: now });
  const projectFor = (id: string, includeArchived = false) => {
    const project = required(state.projects.find((p) => p.id === id), "Project");
    if (project.archived && !includeArchived) throw new CastleError("Restore this project before editing it.", "ARCHIVED", 409);
    return project;
  };
  const taskFor = (id: string, includeArchived = false) => {
    const task = required(state.tasks.find(t => t.id === id), "Task");
    if (task.archived && !includeArchived) throw new CastleError("Restore this task before editing it.", "ARCHIVED", 409);
    return task;
  };
  const log = (text: string, projectId?: string, task?: Task) => {
    const entry: Activity = { id: uid(), actorId: actor.id, text, createdAt: now, projectId, taskId: task?.id };
    state.activity.unshift(entry);
    if (task) {
      task.activity.unshift(entry);
      task.updatedAt = now;
    } else if (projectId) {
      projectFor(projectId, true).updatedAt = now;
    }
  };
  const notify = (recipientId: string, kind: Notification["kind"], title: string, body: string, projectId?: string, taskId?: string) => {
    state.notifications.unshift({ id: uid(), recipientId, kind, title, body, projectId, taskId, read: false, createdAt: now });
  };
  const mentions = (body: string, subject: string, project: Project, taskId?: string) => {
    for (const employee of state.employees) {
      if (employee.id !== actor.id && projectAccess(employee, project) && body.toLowerCase().includes("@" + employee.name.toLowerCase())) {
        notify(employee.id, "Mention", `${actor.name} mentioned you`, subject, project.id, taskId);
      }
    }
  };
  const validateAssignment = (input: TaskInput) => {
    const project = projectFor(input.projectId);
    required(state.employees.find((e) => e.id === input.assigneeId), "Assignee");
    permit(projectAccess(actor, project));
    permit(actor.role !== "Employee" || input.assigneeId === actor.id);
    // An assignment adds the employee to the project so the new work is visible.
    if (!project.memberIds.includes(input.assigneeId)) project.memberIds.push(input.assigneeId);
  };
  const runRules = (project: Project, task?: Task) => {
    const board = task ? state.boards.tasks : state.boards.projects;
    const changes = applyStatusRules(board, actor, now, project, task);
    if (changes.length) log(`Automation updated ${changes.join(", ")} on “${task?.title ?? project.name}”.`, project.id, task);
  };

  if (command.type === "inviteUser") {
    permit(actor.role === "Administrator");
    const input = command.input;
    if (input.projectId) projectFor(input.projectId);
    if (state.employees.some(e => e.email.toLowerCase() === input.email) ||
        state.invitations.some(i => i.email === input.email && i.status === "Pending")) {
      throw new CastleError("This email already has access or a pending invitation.", "DUPLICATE_EMAIL", 409);
    }
    state.invitations.unshift({ ...input, id: uid(), createdAt: now, status: "Pending" });
  } else if (command.type === "revokeInvitation" || command.type === "acceptInvitation") {
    if (command.type === "revokeInvitation") permit(actor.role === "Administrator");
    const invite = required(state.invitations.find(i => i.id === command.invitationId), "Invitation");
    if (invite.status !== "Pending") throw new CastleError("This invitation is no longer pending.", "INVITATION_CLOSED", 409);
    if (command.type === "revokeInvitation") invite.status = "Revoked";
    else {
      if (state.employees.some(e => e.email.toLowerCase() === invite.email)) throw new CastleError("This email already has access.", "DUPLICATE_EMAIL", 409);
      const person: Employee = { id: uid(), name: invite.name, email: invite.email, role: invite.role, title: invite.role,
        team: state.settings.teamName, initials: invite.name.split(/\s+/).slice(0, 2).map(s => s[0]).join("").toUpperCase(), color: "#dce9dd" };
      state.employees.push(person);
      if (invite.projectId) projectFor(invite.projectId).memberIds.push(person.id);
      invite.status = "Accepted";
      setViewer(state, person);
      return state;
    }
  } else if (command.type === "createProject" || command.type === "updateProject") {
    permit(actor.role !== "Employee");
    let project: Project;
    let previousOwner: string | undefined;
    let statusChanged = false;
    if (command.type === "createProject") {
      project = { ...command.input, id: uid(), createdAt: now, updatedAt: now };
      if (actor.role === "Manager") project.memberIds.push(actor.id);
      state.projects.unshift(project);
      initializeRow(state.boards.projects, project.id, command);
    } else {
      project = projectFor(command.projectId);
      permit(projectAccess(actor, project));
      previousOwner = project.ownerId;
      const before = project.status ?? "To Do";
      Object.assign(project, command.input);
      statusChanged = before !== (project.status ?? "To Do");
    }
    project.memberIds = [...new Set([...project.memberIds, project.ownerId])];
    for (const id of project.memberIds) required(state.employees.find(e => e.id === id), "Project member");
    if (state.tasks.some(t => t.projectId === project.id && !project.memberIds.includes(t.assigneeId))) {
      throw new CastleError("Reassign this member’s tasks before removing them from the project.", "ASSIGNED_MEMBER", 409);
    }
    log(`${previousOwner ? "Updated" : "Created"} project “${project.name}”.`, project.id);
    if (statusChanged) runRules(project);
    if (project.ownerId !== previousOwner) notify(project.ownerId, "Assignment", "You own a project", project.name, project.id);
  } else if ("board" in command) {
    const board = state.boards[command.board];
    if (command.type === "setBoardColumns") {
      setColumns(board, command.columns);
    } else if (command.type === "duplicateBoardColumn") {
      const activeProjects = new Set(state.projects.filter(p => !p.archived && projectAccess(actor, p)).map(p => p.id));
      const writable = command.board === "tasks"
        ? state.tasks.filter(t => !t.archived && activeProjects.has(t.projectId) &&
            (actor.role !== "Employee" || t.assigneeId === actor.id)).map(t => t.id)
        : actor.role === "Employee" ? [] : activeProjects;
      duplicateColumn(board, command, writable);
    } else if (command.type === "setBoardGroups") {
      setGroups(board, command.groups);
    } else if (command.type === "setBoardRules") {
      permit(actor.role !== "Employee");
      for (const rule of command.rules) {
        if (rule.field === "person") required(state.employees.find(e => e.id === rule.value), "Employee");
      }
      board.rules = command.rules;
    } else {
      const rowFor = (id: string) => {
        const archiving = command.type === "archiveRows";
        const task = command.board === "tasks" ? taskFor(id, archiving) : undefined;
        const project = projectFor(task?.projectId ?? id, archiving && !task);
        permit(projectAccess(actor, project));
        permit(actor.role !== "Employee" || (!archiving && task?.assigneeId === actor.id));
        return { project, task };
      };
      if (command.type === "setBoardCell") {
        const { rowId, columnId, value } = command;
        const { task, project } = rowFor(rowId);
        const column = setCell(board, rowId, columnId, value);
        log(`Updated ${column.name} on “${task?.title ?? project.name}”.`, project.id, task);
      } else if (command.type === "moveBoardRows") {
        command.ids.forEach(rowFor);
        if (command.beforeId) rowFor(command.beforeId);
        moveRows(board, state[command.board], command);
      } else {
        for (const id of command.ids) {
          const { task, project } = rowFor(id);
          if (command.type === "archiveRows") {
            const row = task ?? project;
            row.archived = command.archived;
            log(`${command.archived ? "Archived" : "Restored"} “${task?.title ?? project.name}”.`, project.id, task);
          } else {
            const newId = uid();
            const name = (task?.title ?? project.name).slice(0, 173) + " (copy)";
            copyRow(board, id, newId);
            if (task) {
              const duplicate: Task = {
                ...task, id: newId, title: name, status: "To Do", createdAt: now, updatedAt: now, completedAt: undefined,
                subtasks: task.subtasks.map(s => ({id: uid(), title: s.title, done: false})),
                comments: [], activity: [], attachments: [], submissions: [],
              };
              state.tasks.unshift(duplicate);
              log(`Duplicated “${task.title}”.`, project.id, duplicate);
              notify(duplicate.assigneeId, "Assignment", "You have a new assignment", name, project.id, newId);
            } else {
              state.projects.unshift({ ...project, id: newId, name, memberIds: [...project.memberIds], status: "To Do", createdAt: now, updatedAt: now });
              log(`Duplicated project “${project.name}”.`, newId);
              notify(project.ownerId, "Assignment", "You own a project", name, newId);
            }
          }
        }
      }
    }
  } else if (command.type === "createTask") {
    validateAssignment(command.input);
    if (actor.role === "Employee") permit(!["In Review", "Done"].includes(command.input.status));
    const task: Task = { ...command.input, id: uid(), createdAt: now, updatedAt: now, attachments: [],
      comments: [], activity: [], submissions: [], completedAt: command.input.status === "Done" ? now : undefined,
      subtasks: (command.subtasks ?? []).map((title) => ({ id: uid(), title, done: false })),
    };
    state.tasks.unshift(task);
    initializeRow(state.boards.tasks, task.id, command);
    log(`Created “${task.title}”.`, task.projectId, task);
    notify(task.assigneeId, "Assignment", "You have a new assignment", task.title, task.projectId, task.id);
  } else if ("taskId" in command) {
    const task = taskFor(command.taskId);
    const project = projectFor(task.projectId);
    permit(projectAccess(actor, project));
    if (command.type !== "commentTask") permit(actor.role !== "Employee" || task.assigneeId === actor.id);
    const previousStatus = task.status;
    const previousAssignee = task.assigneeId;
    switch (command.type) {
      case "updateTask": {
        const next = { ...task, ...command.input };
        validateAssignment(next);
        if (actor.role === "Employee" && next.status !== task.status) {
          permit(task.status !== "In Review" && !["In Review", "Done"].includes(next.status));
        }
        Object.assign(task, command.input);
        task.completedAt = task.status === "Done" ? task.completedAt ?? now : undefined;
        log(previousStatus !== task.status ? `Moved "${task.title}" from ${previousStatus} to ${task.status}.` : `Updated “${task.title}”.`, task.projectId, task);
        break;
      }
      case "editSubtask": {
        if (command.subtaskId) {
          const subtask = required(task.subtasks.find(s => s.id === command.subtaskId), "Subtask");
          if (command.title) subtask.title = command.title;
          else task.subtasks = task.subtasks.filter(s => s.id !== subtask.id);
          log(`${command.title ? "Renamed" : "Removed"} subtask “${subtask.title}”.`, project.id, task);
        } else {
          const title = required(command.title, "Subtask title");
          task.subtasks.push({ id: uid(), title, done: false });
          log(`Added subtask “${title}”.`, project.id, task);
        }
        break;
      }
      case "toggleSubtask": {
        const subtask = required(task.subtasks.find((s) => s.id === command.subtaskId), "Subtask");
        subtask.done = !subtask.done;
        log(`${subtask.done ? "Completed" : "Reopened"} “${subtask.title}”.`, project.id, task);
        break;
      }
      case "commentTask":
        task.comments.push({ id: uid(), authorId: actor.id, body: command.body, createdAt: now });
        log(`Commented on “${task.title}”.`, project.id, task);
        mentions(command.body, task.title, project, task.id);
        break;
      case "submitTask":
        if (task.status === "In Review" || task.status === "Done") throw new CastleError("This task has already been submitted.", "INVALID_STATUS", 409);
        task.submissions.unshift({ id: uid(), authorId: actor.id, note: command.note, attachment: command.attachment, createdAt: now });
        if (command.attachment) task.attachments.push(file(command.attachment));
        task.status = "In Review";
        log(`Submitted “${task.title}” for review.`, project.id, task);
        notify(project.ownerId, "Review request", "Work is ready for review", task.title, project.id, task.id);
        break;
      case "reviewTask":
        permit(actor.role !== "Employee");
        if (task.status !== "In Review") throw new CastleError("Only submitted tasks can be reviewed.", "INVALID_STATUS", 409);
        if (command.decision === "changes" && !command.feedback) throw new CastleError("Describe the changes you need.", "FEEDBACK_REQUIRED");
        task.status = command.decision === "approve" ? "Done" : "In Progress";
        task.completedAt = task.status === "Done" ? now : undefined;
        if (command.feedback) task.comments.push({ id: uid(), authorId: actor.id, body: command.feedback, createdAt: now });
        log(`${command.decision === "approve" ? "Approved" : "Requested changes to"} “${task.title}”.`, project.id, task);
        notify(task.assigneeId, "Reminder", command.decision === "approve" ? "Your work was approved" : "Changes requested", task.title, project.id, task.id);
        break;
    }
    if (previousStatus !== task.status) runRules(projectFor(task.projectId), task);
    if (previousAssignee !== task.assigneeId) notify(task.assigneeId, "Assignment", "You have a new assignment", task.title, task.projectId, task.id);
  } else if (command.type === "createMistake" || command.type === "updateMistake" || command.type === "deleteMistake") {
    const checkAccess = ({ projectId, memberId }: MistakeInput) => {
      const project = projectFor(projectId);
      permit(projectAccess(actor, project) && (actor.role !== "Employee" || memberId === actor.id));
      return project;
    };
    const index = command.type === "createMistake" ? -1 : state.mistakes.findIndex(item => item.id === command.mistakeId);
    if (command.type !== "createMistake") checkAccess(required(state.mistakes[index], "Mistake"));
    if (command.type === "deleteMistake") {
      state.mistakes.splice(index, 1);
    } else {
      const project = checkAccess(command.input);
      const memberId = command.input.memberId;
      required(state.employees.find(person => person.id === memberId), "Responsible member");
      permit(project.ownerId === memberId || project.memberIds.includes(memberId));
      if (command.type === "updateMistake") {
        const { id, createdAt } = state.mistakes[index];
        state.mistakes[index] = { ...command.input, id, createdAt, updatedAt: now };
      } else {
        state.mistakes.unshift({ ...command.input, id: uid(), createdAt: now, updatedAt: now });
      }
    }
  } else if (command.type === "readNotification") {
    const item = required(state.notifications.find((n) => n.id === command.notificationId), "Notification");
    permit(item.recipientId === actor.id);
    item.read = true;
  } else if (command.type === "readAll") {
    state.notifications.filter((n) => n.recipientId === actor.id).forEach((n) => { n.read = true; });
  } else if (command.type === "updateSettings") {
    const input = command.input;
    if (input.organization !== undefined || input.teamName !== undefined) permit(actor.role === "Administrator");
    if (input.displayName) {
      actor.name = input.displayName;
      actor.initials = actor.name.split(/\s+/).slice(0, 2).map((s) => s[0]).join("").toUpperCase();
    }
    if (input.email) actor.email = input.email;
    if (input.emailNotifications !== undefined) actor.emailNotifications = input.emailNotifications;
    if (input.desktopNotifications !== undefined) actor.desktopNotifications = input.desktopNotifications;
    Object.assign(state.settings, input);
  } else if (command.type === "createThread") {
    const project = projectFor(command.projectId);
    permit(projectAccess(actor, project));
    state.threads.unshift({ id: uid(), authorId: actor.id, projectId: project.id, title: command.title,
      body: command.body, createdAt: now, comments: [], attachments: command.attachment ? [file(command.attachment)] : [] });
    log(`Started “${command.title}”.`, project.id);
    mentions(command.body, command.title, project);
  } else if (command.type === "replyThread") {
    const thread = required(state.threads.find((t) => t.id === command.threadId), "Discussion");
    const project = projectFor(thread.projectId);
    permit(projectAccess(actor, project));
    thread.comments.push({ id: uid(), authorId: actor.id, body: command.body, createdAt: now,
      attachments: command.attachment ? [file(command.attachment)] : [] });
    log(`Replied to “${thread.title}”.`, project.id);
    mentions(command.body, thread.title, project);
  }
  setViewer(state, actor);
  return state;
}

const storageKey = "castle.synthetic-workspace.v2";
type DemoStorage = Pick<Storage, "getItem" | "setItem">;

export class MockCastleApi implements CastleApi {
  private state: Workspace;
  private actorId: string;
  constructor(seed: Workspace, private readonly storage?: DemoStorage) {
    this.state = structuredClone(seed);
    this.actorId = seed.viewerId;
  }
  setActor(id: string) {
    this.actorId = id;
  }
  private readLatest() {
    const saved = this.storage?.getItem(storageKey);
    if (saved) {
      try { this.state = workspaceSchema.parse(JSON.parse(saved)); }
      catch { throw new CastleError("Saved demo data is unreadable. Clear this site's Castle demo storage to start fresh.", "DEMO_STORAGE_ERROR"); }
    }
    return structuredClone(this.state);
  }
  async getWorkspace(): Promise<Workspace> {
    const next = this.readLatest();
    setViewer(next, required(next.employees.find((p) => p.id === this.actorId), "Demo viewer"));
    return next;
  }
  async execute(command: Command): Promise<Workspace> {
    const update = () => {
      const next = applyCommand(this.readLatest(), command, this.actorId);
      this.storage?.setItem(storageKey, JSON.stringify(next));
      this.state = next;
      this.actorId = next.viewerId;
      return structuredClone(next);
    };
    return typeof window !== "undefined" && navigator.locks
      ? navigator.locks.request(storageKey, update)
      : update();
  }
}
