import {
  CastleError, deletedMemberId, hasMention,
  type Activity, type Attachment, type BoardName, type Command, type Comment, type DiscussionThread, type Employee,
  type Notification, type Project, type Task, type TaskInput, type Workspace,
} from "./domain";
import { applyStatusRules, copyRow, duplicateColumn, initializeRow, moveRows, setCell, setColumns, setGroups } from "./board-operations";
import { changeStandaloneBoard } from "./board-import";
import { installBoardAutomations, reconcileTaskGroups } from "./board-automations";
import { runBoardAutomations, settleAutomationInvite } from "./run-board-automations";
import { createTasks } from "./create-tasks";
import { changeBoardDiscussion } from "./board-updates";
import { changeColumnType } from "./change-column-type";
import { projectTaskIds, removeRows, sameTaskSelection } from "./delete-rows";
import { canonicalTeam, defaultMemberTeam, isActiveMember } from "./teams";
import { checkNewAssignments, recordAccess, updateMember } from "./member-access";
import { standaloneTaskAccess, taskAccess } from "./task-access";
import { hasPage, pageRole } from "./page-access";
import { canManageMistake, canUseProject, commandActor, projectAccess, workScope } from "./work-access";

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new CastleError(`${label} could not be found.`, "NOT_FOUND", 404);
  return value;
}
export { projectAccess } from "./work-access";
export function setViewer(state: Workspace, person: Employee) {
  state.viewerId = person.id;
  Object.assign(state.settings, {
    displayName: person.name, email: person.email,
    emailNotifications: person.emailNotifications ?? true,
    desktopNotifications: person.desktopNotifications ?? false,
  });
}

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
}

function shortened(value: string, maxLength: number) {
  // Avoid splitting a UTF-16 surrogate pair when appending a suffix to a full-length title.
  return value.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, "");
}

function pendingInvitation(state: Workspace, invitationId: string) {
  const invite = required(state.invitations.find(i => i.id === invitationId), "Invitation");
  if (invite.status !== "Pending") throw new CastleError("This invitation is no longer pending.", "INVITATION_CLOSED", 409);
  return invite;
}

/** Call after verifying the single-use token and email inside the database transaction. */
export function acceptVerifiedInvitation(previous: Workspace, invitationId: string): Workspace {
  const state = structuredClone(previous);
  installBoardAutomations(state);
  const invite = pendingInvitation(state, invitationId);
  if (state.employees.some(e => e.email.toLowerCase() === invite.email)) {
    throw new CastleError("This email already has access.", "DUPLICATE_EMAIL", 409);
  }
  const person: Employee = {
    id: crypto.randomUUID(), name: invite.name, email: invite.email, role: invite.role, title: invite.role,
    team: invite.team ?? defaultMemberTeam(state.settings.teamName), initials: initials(invite.name), color: "#dce9dd",
  };
  if (invite.projectId) {
    const project = required(state.projects.find(p => p.id === invite.projectId), "Project");
    if (project.archived) throw new CastleError("The invited project is archived.", "ARCHIVED", 409);
    project.memberIds.push(person.id);
  }
  state.employees.push(person);
  invite.status = "Accepted";
  settleAutomationInvite(state, invite.id, person.id, new Date().toISOString(), person.id);
  recordAccess(state, person, person, "Accepted", person.role + " · " + person.team);
  setViewer(state, person);
  return state;
}

/** Run an already validated command on a private copy. Only the caller selects the actor. */
export function applyChange(
  previous: Workspace,
  actorId: string,
  command: Exclude<Command, { type: "acceptInvitation" }>,
  mode: "demo" | "api",
  uploads?: Pick<Attachment, "id" | "name" | "size">[],
): Workspace {
  const state = structuredClone(previous);
  const viewer = required(state.employees.find(e => e.id === actorId), "Workspace member");
  if (!isActiveMember(viewer)) throw new CastleError("This account is inactive.", "FORBIDDEN", 403);
  const actor = commandActor(viewer, command);
  installBoardAutomations(state);
  const inactive = new Set(state.employees.filter(p => !isActiveMember(p)).map(p => p.id));
  function permit(condition: boolean) {
    if (!condition) throw new CastleError(
      mode === "demo" ? "Your current demo role cannot make this change." : "You don’t have permission to make this change.",
      "FORBIDDEN", 403,
    );
  }
  const now = new Date().toISOString();
  const uid = () => crypto.randomUUID();
  const file = (name: string): Attachment => ({ id: uid(), name, size: mode === "demo" ? "Demo attachment" : "Filename only", createdAt: now });
  // Binary references are minted by the upload handler. Raw command data can
  // add external links or remove existing IDs on the authorized record only.
  const added: Attachment[] = mode === "demo" && "demoFiles" in command
    ? [...(command.demoFiles ?? [])]
    : (uploads ?? []).map(upload => ({ ...upload, createdAt: now, downloadable: true }));
  if ("attachmentLinks" in command) {
    for (const link of command.attachmentLinks ?? []) added.push({ ...link, id: uid(), size: "Link", createdAt: now });
  }
  const remove = "removeAttachmentIds" in command ? command.removeAttachmentIds ?? [] : [];
  const editsFiles = added.length > 0 || remove.length > 0;
  const editedFiles = (files: Attachment[] = []) => {
    const removals = new Set(remove);
    const kept = files.filter(item => !removals.delete(item.id));
    if (removals.size) throw new CastleError("Attachments changed. Reload the item and try again.", "STALE_ATTACHMENTS", 409);
    return kept.concat(added);
  };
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
  const authorizeTask = (task: Task) => {
    if (task.projectId === null) {
      permit(standaloneTaskAccess(task, actor.role, actor.id));
      return;
    }
    const project = projectFor(task.projectId);
    permit(projectAccess(actor, project));
    permit(actor.role !== "Employee" || task.assigneeId === actor.id || (mode === "demo" && command.type === "commentTask"));
    return project;
  };
  const authorizeRow = (board: BoardName, id: string, archiving = false) => {
    if (board === "tasks") {
      const task = taskFor(id, archiving);
      return { row: task, task, project: authorizeTask(task), name: task.title };
    }
    const project = projectFor(id, archiving);
    permit(projectAccess(actor, project));
    return { row: project, task: undefined, project, name: project.name };
  };
  const log = (text: string, projectId?: string | null, task?: Task, discussionId?: string) => {
    const entry: Activity = { id: uid(), actorId: actor.id, text, createdAt: now, projectId: projectId ?? undefined, taskId: task?.id,
      ...(discussionId ? { discussionId } : {}) };
    state.activity.unshift(entry);
    if (task) {
      task.activity.unshift(entry);
      task.updatedAt = now;
    } else if (projectId) {
      projectFor(projectId, true).updatedAt = now;
    }
  };
  const notify = (recipientId: string, kind: Notification["kind"], title: string, body: string, projectId?: string | null, taskId?: string) => {
    if (recipientId === deletedMemberId || inactive.has(recipientId)) return;
    state.notifications.unshift({ id: uid(), recipientId, kind, title, body, projectId: projectId ?? undefined, taskId, read: false, createdAt: now });
  };
  const mentions = (body: string, subject: string, project: Project | undefined, task?: Task) => {
    if (!body.includes("@")) return;
    for (const employee of state.employees) {
      if (!isActiveMember(employee)) continue;
      const role = pageRole(employee, "work");
      if (task && role === "Employee" && task.assigneeId !== employee.id) continue;
      const canRead = project ? canUseProject(employee, task ? "work" : "projects", project)
        : task && hasPage(employee, "work") && standaloneTaskAccess(task, role, employee.id);
      if (employee.id !== actor.id && canRead && hasMention(body, employee)) {
        notify(employee.id, "Mention", `${shortened(actor.name, 165)} mentioned you`, subject, project?.id, task?.id);
      }
    }
  };
  const postTaskComment = (task: Task, project: Project | undefined, body: string, parentId?: string, attachments?: Attachment[]) => {
    if (parentId) required(task.comments.find(c => !c.parentId && c.id === parentId), "Update");
    task.comments.push({
      id: uid(), authorId: actor.id, body, createdAt: now,
      ...(parentId ? { parentId } : { seenBy: [actor.id] }), ...(attachments ? { attachments } : {}),
    });
    log(`${parentId ? "Replied to an update on" : "Commented on"} “${task.title}”.`, task.projectId, task);
    mentions(body, task.title, project, task);
  };
  const postProjectComment = (
    project: Project, body: string, attachments: Attachment[] = [], thread?: DiscussionThread, title?: string,
  ) => {
    const post = { id: uid(), authorId: actor.id, body, createdAt: now, attachments };
    if (thread) {
      thread.comments.push(post);
      log(`Replied to “${thread.title}”.`, project.id, undefined, thread.id);
      mentions(body, thread.title, project);
    } else {
      // Preserve the subject format for historical project threads and mentions.
      const subject = title ?? shortened(Array.from(body.replace(/\s+/g, " ")).slice(0, 100).join(""), 180).trimEnd();
      state.threads.unshift({
        ...post, projectId: project.id, title: subject, comments: [], seenBy: [actor.id], ...(!title ? { inlineUpdate: true } : {}),
      });
      log(`Started “${subject}”.`, project.id, undefined, post.id);
      mentions(body, subject, project);
    }
  };
  const validateAssignment = (input: TaskInput, previous?: Task) => {
    const historical = input.assigneeId === deletedMemberId && previous?.assigneeId === deletedMemberId;
    if (historical && (input.status !== "Done" || previous.projectId !== input.projectId)) {
      throw new CastleError("Choose an active assignee before reopening or moving this task.", "INVALID_ASSIGNEE");
    }
    if (!historical) required(state.employees.find((e) => e.id === input.assigneeId), "Assignee");
    permit(actor.role !== "Employee" || input.assigneeId === actor.id);
    if (input.projectId === null) return;
    const project = projectFor(input.projectId);
    permit(projectAccess(actor, project));
    // An assignment adds the employee to the project so the new work is visible.
    if (!historical && !project.memberIds.includes(input.assigneeId)) project.memberIds.push(input.assigneeId);
  };
  const runRules = (row: Project | Task) => {
    const isTask = "assigneeId" in row;
    const project = isTask && row.projectId !== null ? projectFor(row.projectId) : undefined;
    const board = isTask ? state.boards.tasks : state.boards.projects;
    const rules = board.rules.filter(r => r.field !== "person" || !inactive.has(r.value));
    const changes = applyStatusRules({ ...board, rules }, actor, now, row, project);
    if (changes.length) log(`Automation updated ${changes.join(", ")} on “${isTask ? row.title : row.name}”.`,
      isTask ? row.projectId : row.id, isTask ? row : undefined);
  };

  if (command.type === "importBoard" || command.type === "createBoard" || command.type === "changeBoard" ||
      command.type === "editBoardItem" || command.type === "addBoardItem" || command.type === "renameBoard") {
    const row = changeStandaloneBoard(state, actor, command, now);
    if (editsFiles) {
      if (!row) throw new CastleError("Choose an item to attach files to.", "INVALID_UPLOAD");
      row.itemAttachments = editedFiles(row.itemAttachments);
    }
    if (command.type === "createBoard" || command.type === "importBoard" || command.type === "renameBoard") {
      installBoardAutomations(state, actor);
    } else {
      runBoardAutomations(previous, state, command, actor.id, now);
    }
  } else if ("employeeId" in command) {
    updateMember(state, actor, command, now);
  } else if (command.type === "inviteUser") {
    permit(actor.role === "Administrator");
    const input = command.input;
    if (input.projectId) projectFor(input.projectId);
    const existing = state.employees.find(e => e.email.toLowerCase() === input.email);
    if (existing && !isActiveMember(existing)) {
      const section = existing.accessStatus === "removed" ? "Removed Users" : "Deactivated Users";
      throw new CastleError(`This account is inactive. Restore its existing access under ${section}.`, "DUPLICATE_EMAIL", 409);
    }
    if (existing || state.invitations.some(i => i.email === input.email && i.status === "Pending")) {
      throw new CastleError("This email already has access or a pending invitation.", "DUPLICATE_EMAIL", 409);
    }
    const team = input.team ?? defaultMemberTeam(state.settings.teamName);
    state.invitations.unshift({ ...input, team, id: uid(), createdAt: now, status: "Pending" });
    recordAccess(state, actor, input, "Invited", input.role + " · " + team, now);
  } else if (command.type === "revokeInvitation") {
    permit(actor.role === "Administrator");
    const invitation = pendingInvitation(state, command.invitationId);
    invitation.status = "Revoked";
    settleAutomationInvite(state, invitation.id, actor.id, now);
    recordAccess(state, actor, { name: invitation.name, email: invitation.email }, "Revoked", "Invitation revoked", now);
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
    if (editsFiles) project.itemAttachments = editedFiles(project.itemAttachments);
    if (project.ownerId === deletedMemberId && (previousOwner !== deletedMemberId || project.status !== "Done")) {
      throw new CastleError("Choose an active project owner.", "INVALID_ASSIGNEE");
    }
    project.memberIds = [...new Set([...project.memberIds, project.ownerId])].filter(id => id !== deletedMemberId);
    for (const id of project.memberIds) required(state.employees.find(e => e.id === id), "Project member");
    if (state.tasks.some(t => t.projectId === project.id && t.assigneeId !== deletedMemberId && !project.memberIds.includes(t.assigneeId))) {
      throw new CastleError("Reassign this member’s tasks before removing them from the project.", "ASSIGNED_MEMBER", 409);
    }
    log(`${previousOwner ? "Updated" : "Created"} project “${project.name}”.`, project.id);
    if (statusChanged) runRules(project);
    if (project.ownerId !== previousOwner) notify(project.ownerId, "Assignment", "You own a project", project.name, project.id);
  } else if (command.type === "postUpdate" || command.type === "toggleUpdateLike" || command.type === "seeUpdates") {
    const attachments = added.length ? added : undefined;
    if (command.board === "standalone") {
      changeBoardDiscussion(state,actor,command,now,attachments);
    } else {
      const { task, project } = authorizeRow(command.board, command.rowId);
      if (command.type === "postUpdate") {
        if (task) {
          postTaskComment(task, project, command.body, command.parentId, attachments);
        } else {
          const thread = command.parentId
            ? required(state.threads.find(t => t.projectId === project.id && t.id === command.parentId), "Update")
            : undefined;
          postProjectComment(project, command.body, attachments, thread);
        }
      } else {
        const roots: (Comment | DiscussionThread)[] = task
          ? task.comments.filter(c => !c.parentId) : state.threads.filter(t => t.projectId === project.id);
        const updates = new Map(roots.map(root => [root.id, root]));
        if (command.type === "toggleUpdateLike") {
          const update = required(updates.get(command.updateId), "Update");
          const likes = update.likedBy ?? [];
          update.likedBy = likes.includes(actor.id) ? likes.filter(id => id !== actor.id) : [...likes, actor.id];
        } else {
          for (const id of new Set(command.updateIds)) {
            const update = required(updates.get(id), "Update");
            const readers = update.seenBy ??= [];
            if (!readers.includes(actor.id)) readers.push(actor.id);
          }
        }
      }
    }
  } else if ("board" in command) {
    const board = state.boards[command.board];
    if (command.type === "setBoardColumns") {
      setColumns(board, command.columns);
    } else if (command.type === "changeColumnType") {
      changeColumnType(state, command);
    } else if (command.type === "duplicateBoardColumn") {
      const activeProjects = new Set(state.projects.filter(p => !p.archived && projectAccess(actor, p)).map(p => p.id));
      const writable = command.board === "tasks"
        ? state.tasks.filter(t => !t.archived && taskAccess(t, actor.role, actor.id, activeProjects)).map(t => t.id)
        : actor.role === "Employee" ? [] : activeProjects;
      duplicateColumn(board, command, writable);
    } else if (command.type === "setBoardGroups") {
      setGroups(board, command.groups);
      if (command.board === "tasks") reconcileTaskGroups(state);
    } else if (command.type === "setBoardRules") {
      permit(actor.role !== "Employee");
      for (const rule of command.rules) {
        if (rule.field === "person") required(state.employees.find(e => e.id === rule.value && isActiveMember(e)), "Employee");
      }
      board.rules = command.rules;
    } else {
      const rowFor = (id: string) => {
        const archiving = command.type === "archiveRows";
        const target = authorizeRow(command.board, id, archiving);
        permit(actor.role !== "Employee" || (!archiving && !!target.task));
        return target;
      };
      if (command.type === "setBoardCell") {
        const { rowId, columnId, value } = command;
        const { task, project, name } = rowFor(rowId);
        const column = setCell(board, rowId, columnId, value);
        if (editsFiles) {
          if (!["doc", "long-text", "files"].includes(column.type)) {
            throw new CastleError("Choose a Doc, Long Text or Files column.", "INVALID_COLUMN");
          }
          const row = (board.cellAttachments ??= {})[rowId] ??= {};
          const files = editedFiles(row[columnId]);
          if (files.length) row[columnId] = files;
          else delete row[columnId];
          if (!Object.keys(row).length) delete board.cellAttachments[rowId];
        }
        log(`Updated ${column.name} on “${name}”.`, project?.id, task);
      } else if (command.type === "moveBoardRows") {
        command.ids.forEach(rowFor);
        if (command.beforeId) rowFor(command.beforeId);
        moveRows(board, state[command.board], command);
      } else {
        for (const id of command.ids) {
          const { task, project, row, name: sourceName } = rowFor(id);
          if (command.type === "archiveRows") {
            if (row.archived && !command.archived) {
              // Members still marked removed can't receive work. The manager restoring an
              // unfinished item assumes any vacant responsibility until reassigned.
              const removed = new Set(state.employees.filter(p => p.accessStatus === "removed").map(p => p.id));
              removed.add(deletedMemberId);
              const takeOver = (item: Task) => {
                if (item.status === "Done") return;
                if (removed.has(item.assigneeId)) {
                  item.assigneeId = actor.id;
                  if (project && !project.memberIds.includes(actor.id)) project.memberIds.push(actor.id);
                  log("Took over assignment from a removed member.", item.projectId, item);
                }
                if (item.standaloneOwnerId && removed.has(item.standaloneOwnerId)) {
                  item.standaloneOwnerId = actor.id;
                  log("Took over review from a removed member.", item.projectId, item);
                }
              };
              if (task) takeOver(task);
              else if (project) {
                if (project.status !== "Done" && removed.has(project.ownerId)) {
                  project.ownerId = actor.id;
                  if (!project.memberIds.includes(actor.id)) project.memberIds.push(actor.id);
                  log("Took over project ownership from a removed member.", project.id);
                }
                for (const item of state.tasks) if (item.projectId === project.id && !item.archived) takeOver(item);
              }
            }
            row.archived = command.archived;
            log(`${command.archived ? "Archived" : "Restored"} “${sourceName}”.`, project?.id, task);
          } else {
            const newId = uid();
            const name = shortened(sourceName, 173) + " (copy)";
            copyRow(board, id, newId);
            if (task) {
              const duplicate: Task = {
                ...task, id: newId, title: name, status: "To Do", createdAt: now, updatedAt: now, completedAt: undefined,
                subtasks: task.subtasks.map(s => ({id: uid(), title: s.title, done: false})),
                comments: [], activity: [], attachments: [], submissions: [],
              };
              if (duplicate.assigneeId === deletedMemberId) {
                duplicate.assigneeId = actor.id;
                if (project && !project.memberIds.includes(actor.id)) project.memberIds.push(actor.id);
              }
              if (duplicate.projectId === null) duplicate.standaloneOwnerId = actor.id;
              state.tasks.unshift(duplicate);
              log(`Duplicated “${task.title}”.`, duplicate.projectId, duplicate);
              notify(duplicate.assigneeId, "Assignment", "You have a new assignment", name, duplicate.projectId, newId);
            } else {
              const ownerId = project.ownerId === deletedMemberId ? actor.id : project.ownerId;
              state.projects.unshift({ ...project, id: newId, name, ownerId, memberIds: [...new Set([...project.memberIds, ownerId])],
                status: "To Do", createdAt: now, updatedAt: now });
              log(`Duplicated project “${project.name}”.`, newId);
              notify(ownerId, "Assignment", "You own a project", name, newId);
            }
          }
        }
      }
    }
  } else if (command.type === "deleteProjects") {
    permit(actor.role !== "Employee");
    const projects = new Map(state.projects.map(project => [project.id, project]));
    for (const id of command.ids) {
      const project = required(projects.get(id), "Project");
      permit(projectAccess(actor, project));
      if (project.archived) throw new CastleError("Restore this project before deleting it.", "ARCHIVED", 409);
    }
    const projectIds = new Set(command.ids);
    // The client only confirms the scope. Always derive the deletion set from
    // the latest full workspace, including archived tasks and hidden rows.
    const taskIds = new Set(projectTaskIds(state.tasks, projectIds));
    if (taskIds.size) {
      const work = workScope(viewer, state.projects, state.tasks);
      if (state.tasks.some(task => taskIds.has(task.id) && !work.allowedTask(task))) {
        throw new CastleError("You need access to every linked task to delete this project.", "FORBIDDEN", 403);
      }
    }
    if (!sameTaskSelection(taskIds, command.taskIds)) {
      throw new CastleError("The linked tasks changed. Close this dialog and review the selection again.", "STALE_PROJECT", 409);
    }
    removeRows(state, taskIds, projectIds);
    log("Deleted " + projectIds.size + (projectIds.size === 1 ? " project." : " projects."));
  } else if (command.type === "deleteTasks") {
    permit(actor.role !== "Employee");
    const tasks = new Map(state.tasks.map(task => [task.id, task]));
    const counts = new Map<string | null, number>();
    for (const id of command.ids) {
      const task = required(tasks.get(id), "Task");
      // Standalone tasks do not share an access boundary just because their project IDs are null.
      if (task.projectId === null || !counts.has(task.projectId)) authorizeTask(task);
      if (task.archived) throw new CastleError("Restore this task before deleting it.", "ARCHIVED", 409);
      counts.set(task.projectId, (counts.get(task.projectId) ?? 0) + 1);
    }
    removeRows(state, new Set(command.ids));
    // Project activity is visible to more people than an individual task.
    for (const [projectId, count] of counts) {
      log("Deleted " + count + (count === 1 ? " task." : " tasks."), projectId);
    }
  } else if (command.type === "createTask") {
    validateAssignment(command.input);
    if (actor.role === "Employee") permit(!["In Review", "Done"].includes(command.input.status));
    createTasks(state, [{ command, actorId: actor.id, itemAttachments: editsFiles ? editedFiles() : undefined }], now);
  } else if ("taskId" in command) {
    const task = taskFor(command.taskId);
    const project = authorizeTask(task);
    const previousStatus = task.status;
    const previousAssignee = task.assigneeId;
    switch (command.type) {
      case "updateTask": {
        const next = { ...task, ...command.input };
        if (task.projectId !== next.projectId) {
          // An assignee must not be able to hide work from the assigning manager.
          if (actor.role === "Employee") {
            permit(next.projectId !== null && (task.projectId !== null || task.standaloneOwnerId === actor.id));
          }
          if (next.projectId === null) task.standaloneOwnerId = actor.id;
          else delete task.standaloneOwnerId;
        }
        validateAssignment(next, task);
        if (actor.role === "Employee" && next.status !== task.status) {
          permit(task.status !== "In Review" && !["In Review", "Done"].includes(next.status));
        }
        Object.assign(task, command.input);
        if (editsFiles) task.itemAttachments = editedFiles(task.itemAttachments);
        if (task.standaloneOwnerId === deletedMemberId && task.status !== "Done") task.standaloneOwnerId = actor.id;
        task.completedAt = task.status === "Done" ? task.completedAt ?? now : undefined;
        log(previousStatus !== task.status ? `Moved "${task.title}" from ${previousStatus} to ${task.status}.` : `Updated “${task.title}”.`, task.projectId, task);
        break;
      }
      case "editSubtask": {
        if (command.subtaskId) {
          const subtask = required(task.subtasks.find(s => s.id === command.subtaskId), "Subtask");
          if (command.title) subtask.title = command.title;
          else task.subtasks = task.subtasks.filter(s => s.id !== subtask.id);
          log(`${command.title ? "Renamed" : "Removed"} subtask “${subtask.title}”.`, task.projectId, task);
        } else {
          const title = required(command.title, "Subtask title");
          task.subtasks.push({ id: uid(), title, done: false });
          log(`Added subtask “${title}”.`, task.projectId, task);
        }
        break;
      }
      case "toggleSubtask": {
        const subtask = required(task.subtasks.find((s) => s.id === command.subtaskId), "Subtask");
        subtask.done = !subtask.done;
        log(`${subtask.done ? "Completed" : "Reopened"} “${subtask.title}”.`, task.projectId, task);
        break;
      }
      case "commentTask":
        postTaskComment(task, project, command.body);
        break;
      case "submitTask": {
        if (task.status === "In Review" || task.status === "Done") throw new CastleError("This task has already been submitted.", "INVALID_STATUS", 409);
        task.submissions.unshift({ id: uid(), authorId: actor.id, note: command.note, attachment: command.attachment,
          ...(added.length ? { attachments: added } : {}), createdAt: now });
        if (command.attachment) task.attachments.push(file(command.attachment));
        task.status = "In Review";
        log(`Submitted “${task.title}” for review.`, task.projectId, task);
        const reviewers = state.employees.filter(e => hasPage(e, "work") && pageRole(e, "work") !== "Employee" &&
          (project ? canUseProject(e, "work", project) : standaloneTaskAccess(task, pageRole(e, "work"), e.id)));
        const ownerId = project?.ownerId ?? task.standaloneOwnerId;
        const reviewer = reviewers.find(e => e.id === ownerId) ?? reviewers.find(e => e.role === "Manager") ?? reviewers[0];
        if (!reviewer) throw new CastleError("This task needs a reviewer.", "REVIEWER_REQUIRED", 409);
        notify(reviewer.id, "Review request", "Work is ready for review", task.title, task.projectId, task.id);
        break;
      }
      case "reviewTask":
        permit(actor.role !== "Employee");
        if (task.status !== "In Review") throw new CastleError("Only submitted tasks can be reviewed.", "INVALID_STATUS", 409);
        if (command.decision === "changes" && !command.feedback) throw new CastleError("Describe the changes you need.", "FEEDBACK_REQUIRED");
        task.status = command.decision === "approve" ? "Done" : "In Progress";
        task.completedAt = task.status === "Done" ? now : undefined;
        if (command.feedback) task.comments.push({ id: uid(), authorId: actor.id, body: command.feedback, createdAt: now, seenBy: [actor.id] });
        log(`${command.decision === "approve" ? "Approved" : "Requested changes to"} “${task.title}”.`, task.projectId, task);
        notify(task.assigneeId, "Reminder", command.decision === "approve" ? "Your work was approved" : "Changes requested", task.title, task.projectId, task.id);
        break;
    }
    if (previousStatus !== task.status) runRules(task);
    if (previousAssignee !== task.assigneeId) notify(task.assigneeId, "Assignment", "You have a new assignment", task.title, task.projectId, task.id);
  } else if (command.type === "createMistake" || command.type === "updateMistake" || command.type === "deleteMistake") {
    const index = command.type === "createMistake" ? -1 : state.mistakes.findIndex(item => item.id === command.mistakeId);
    const existing = command.type === "createMistake" ? undefined : required(state.mistakes[index], "Mistake");
    if (existing) permit(canManageMistake(viewer, existing.memberId, existing.team));
    if (command.type === "deleteMistake") {
      state.mistakes.splice(index, 1);
    } else {
      const memberId = command.input.memberId;
      const team = existing?.memberId === memberId ? existing.team :
        canonicalTeam(required(state.employees.find(person => person.id === memberId), "Responsible member").team);
      permit(canManageMistake(viewer, memberId, team));
      const itemAttachments = editsFiles ? editedFiles(existing?.itemAttachments) : existing?.itemAttachments;
      const item = { ...command.input, team, id: existing?.id ?? uid(), createdAt: existing?.createdAt ?? now,
        updatedAt: now, ...(itemAttachments ? { itemAttachments } : {}) };
      if (existing) state.mistakes[index] = item;
      else state.mistakes.unshift(item);
    }
  } else if (command.type === "readNotification" || command.type === "unreadNotification") {
    const item = required(state.notifications.find((n) => n.id === command.notificationId), "Notification");
    permit(item.recipientId === actor.id && workScope(viewer, state.projects, state.tasks, state.boards.standalone).canRead(item));
    item.read = command.type === "readNotification";
  } else if (command.type === "readAll") {
    const { canRead } = workScope(viewer, state.projects, state.tasks, state.boards.standalone);
    state.notifications.filter(n => n.recipientId === actor.id && canRead(n)).forEach(n => { n.read = true; });
  } else if (command.type === "updateSettings") {
    const input = command.input;
    if (input.organization !== undefined || input.teamName !== undefined) permit(actor.role === "Administrator");
    if (input.displayName) {
      actor.name = input.displayName;
      actor.initials = initials(actor.name);
    }
    if (input.email) actor.email = input.email;
    if (input.emailNotifications !== undefined) actor.emailNotifications = input.emailNotifications;
    if (input.desktopNotifications !== undefined) actor.desktopNotifications = input.desktopNotifications;
    Object.assign(state.settings, input);
  } else if (command.type === "createThread") {
    const project = projectFor(command.projectId);
    permit(projectAccess(actor, project));
    postProjectComment(project, command.body, command.attachment ? [file(command.attachment)] : [], undefined, command.title);
  } else if (command.type === "replyThread") {
    const thread = required(state.threads.find((t) => t.id === command.threadId), "Project update");
    const project = projectFor(thread.projectId);
    permit(projectAccess(actor, project));
    postProjectComment(project, command.body, command.attachment ? [file(command.attachment)] : [], thread);
  }
  if (inactive.size && !("employeeId" in command)) checkNewAssignments(previous, state, inactive);
  setViewer(state, viewer);
  return state;
}
