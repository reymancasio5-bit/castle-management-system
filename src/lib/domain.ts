import { z } from "zod";
import { columnTypes } from "./column-kinds";
import { canonicalTeam, UNASSIGNED_TEAM } from "./teams";
import { pageIds } from "./page-access";

export const roles = ["Administrator", "Manager", "Employee"] as const;
export const priorities = ["Low", "Medium", "High"] as const;
export const statuses = ["To Do", "In Progress", "Blocked", "In Review", "Done"] as const;
export type Role = (typeof roles)[number];
export type Priority = (typeof priorities)[number];
export type Status = (typeof statuses)[number];
export type TaskStatus = Status;
export type DataMode = "demo" | "api";
// Historical attribution only. This value never represents a sign-in or an assignable employee.
export const deletedMemberId = "deleted";

const id = z.string().trim().min(1).max(120);
const title = z.string().trim().min(1, "Enter a title").max(180);
const body = z.string().trim().min(1, "Enter a message").max(8000);
const timestamp = z.string().datetime({ offset: true });
const date = z.string().date("Choose a valid date");
const filename = z.string().trim().min(1).max(255);
const memberTeam = title.transform(canonicalTeam);
const invitationInput = z.object({
  name: title, email: z.string().trim().email().toLowerCase(),
  role: z.enum(["Manager", "Employee"]), projectId: id.optional(), team: memberTeam.optional(),
});
const invitationSchema = invitationInput.extend({
  id, createdAt: timestamp, status: z.enum(["Pending", "Accepted", "Revoked"]),
});
const pageAccess = z.partialRecord(z.enum(pageIds), z.boolean());
// Ignore retired Discussions overrides in old workspaces without granting Project access.
const storedPageAccess = z.preprocess(value=>{
  if (!value || typeof value!=="object" || !Object.hasOwn(value,"discussions")) return value;
  return Object.fromEntries(Object.entries(value).filter(([key])=>key!=="discussions"));
},pageAccess);
export const employeeSchema = z.object({
  id: id.refine(value => value !== deletedMemberId), name: title, role: z.enum(roles), title, team: title, email: z.string().email(),
  initials: z.string().min(1).max(6), color: z.string(),
  accessStatus: z.enum(["active", "deactivated", "removed"]).optional(),
  accessRevision: z.number().int().nonnegative().optional(),
  roleBeforeAdmin: z.enum(["Manager", "Employee"]).optional(),
  pageAccess: storedPageAccess.optional(),
  emailNotifications: z.boolean().optional(), desktopNotifications: z.boolean().optional(),
});
export const accessEvent = z.object({
  id, createdAt: timestamp, actor: title, actorId: id.optional(), target: title, targetId: id.optional(), email: z.string().email().optional(),
  action: z.enum(["Invited", "Accepted", "Revoked", "Team changed", "Role changed", "Page access changed", "Deactivated", "Reactivated", "Removed", "Deleted", "Work reassigned", "Password reset"]),
  detail: z.string(),
});
export type AccessEvent = z.infer<typeof accessEvent>;
export const accessQuery = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("history"), before: z.string().regex(/^[1-9][0-9]{0,17}$/).optional() }),
  z.strictObject({ type: z.literal("preview"), employeeId: id }),
]);
export type AccessQuery = z.infer<typeof accessQuery>;
export const transferCounts = z.strictObject({
  tasks: z.number().int().nonnegative(), projects: z.number().int().nonnegative(), listings: z.number().int().nonnegative(),
});
export type TransferCounts = z.infer<typeof transferCounts>;
const accessTarget = { employeeId: id, revision: z.number().int().nonnegative() };
const handoff = { toId: id.optional(), expected: transferCounts.optional() };
const webLink = z.url({ protocol: /^https?$/, error: "Enter an HTTP or HTTPS link." });
const attachmentUrl = z.string().trim().max(8192).refine(value => {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password;
}, "Enter an HTTP or HTTPS link without credentials.");
export const attachmentLinkSchema = z.strictObject({ name: filename, url: attachmentUrl });
const attachmentSchema = z.object({
  id, name: filename, size: z.string(), createdAt: timestamp, downloadable: z.boolean().optional(),
  url: attachmentUrl.optional(),
});
const itemAttachments = z.array(attachmentSchema).optional();
export const projectInputSchema = z.object({
  name: title, description: z.string(), ownerId: id, memberIds: z.array(id),
  targetDate: date, color: z.string(), status: z.enum(statuses).optional(), priority: z.enum(priorities).optional(),
});
export const projectSchema = projectInputSchema.extend({
  id, itemAttachments, archived: z.boolean().optional(), createdAt: timestamp.optional(), updatedAt: timestamp.optional(),
});
const updateFeedback = { likedBy: z.array(id).optional(), seenBy: z.array(id).optional() };
const commentSchema = z.object({
  id, authorId: id, body, createdAt: timestamp, attachments: z.array(attachmentSchema).optional(),
  parentId: id.optional(), ...updateFeedback,
});
const activitySchema = z.object({
  id, actorId: id, text: z.string(), createdAt: timestamp,
  projectId: id.optional(), taskId: id.optional(), discussionId: id.optional(),
});
const submissionSchema = z.object({
  id, authorId: id, note: body, createdAt: timestamp, attachment: filename.optional(),
  attachments: z.array(attachmentSchema).optional(),
});
const subtaskSchema = z.object({ id, title, done: z.boolean() });
export const taskInputSchema = z.object({
  title, description: z.string().trim().max(8000), projectId: id.nullable(), assigneeId: id,
  priority: z.enum(priorities), dueDate: date,
  effort: z.number().finite().positive("Estimate must be greater than zero").max(1000),
  status: z.enum(statuses),
});
export const TaskInputSchema = taskInputSchema;
export const taskSchema = taskInputSchema.extend({
  standaloneOwnerId: id.optional(),
  boardSource: z.strictObject({ boardId: z.uuid(), rowId: id }).optional(),
  id, subtasks: z.array(subtaskSchema), comments: z.array(commentSchema),
  attachments: z.array(attachmentSchema), itemAttachments, activity: z.array(activitySchema),
  submissions: z.array(submissionSchema), createdAt: timestamp, updatedAt: timestamp,
  completedAt: timestamp.optional(), archived: z.boolean().optional(),
});
export const mistakeInputSchema = z.object({
  memberId: id, dateFound: date,
  detail: z.string().trim().min(1, "Describe what happened.").max(8000),
  severity: z.enum(priorities), status: z.enum(["Open", "Resolved"]), repeat: z.boolean(),
  link: webLink.optional(), evidenceLink: webLink.optional(),
});
const mistakeSchema = mistakeInputSchema.extend({ id, itemAttachments, team: memberTeam.optional(), createdAt: timestamp, updatedAt: timestamp });
export const notificationSchema = z.object({
  id, recipientId: id, kind: z.enum(["Assignment", "Mention", "Reminder", "Review request"]),
  title, body, read: z.boolean(), createdAt: timestamp, taskId: id.optional(), projectId: id.optional(),
  boardId: z.uuid().optional(), rowId: id.optional(), updateId: id.optional(), listingId: id.optional(),
});
const threadSchema = z.object({
  id, projectId: id, title, authorId: id, body, createdAt: timestamp,
  comments: z.array(commentSchema), attachments: z.array(attachmentSchema), inlineUpdate: z.boolean().optional(), ...updateFeedback,
});
export const settingsSchema = z.object({
  displayName: title, email: z.string().email(), organization: title, teamName: title,
  emailNotifications: z.boolean(), desktopNotifications: z.boolean(),
});
// Row, group and column IDs are also used as keys in serialized dictionaries.
const boardKey = id.refine(key => !Object.hasOwn(Object.prototype, key) && key !== "prototype", "Invalid board key");
const boardName = z.enum(["tasks", "projects"]);
const cellValue = z.string().max(32000, "Keep the cell under 32,000 characters.");
const rowCells = z.record(boardKey, cellValue);
const boardColumnSchema = z.object({
  id: boardKey, type: id, name: title, width: z.number().finite().min(40).max(1600),
  options: z.array(title).optional(), colors: z.array(z.string().regex(/^#[a-fA-F0-9]{6}$/)).optional(), formula: z.string().max(4000).optional(), builtin: z.boolean().optional(),
}).strict();
const boardGroupSchema = z.object({ id: boardKey, name: title, color: z.string().min(1).max(80) }).strict();
const boardRuleSchema = z.object({
  id: boardKey, when: z.enum(statuses), field: z.enum(["priority", "date", "person"]), value: id,
}).strict().refine(rule => {
  if (rule.field === "priority") return z.enum(priorities).safeParse(rule.value).success;
  if (rule.field === "date") return /^\d{1,3}$/.test(rule.value) && Number(rule.value) <= 365;
  return true;
}, "Choose a priority, an employee, or a number of days from 0 to 365.");
const uniqueIds = (items: { id: string }[]) => new Set(items.map(item => item.id)).size === items.length;
const columns = z.array(boardColumnSchema).min(1).refine(uniqueIds, "Duplicate column ID");
const groups = z.array(boardGroupSchema).refine(uniqueIds, "Duplicate group ID");
const rules = z.array(boardRuleSchema).refine(uniqueIds, "Duplicate rule ID");
const rowIds = z.array(boardKey).refine(ids => new Set(ids).size === ids.length, "Duplicate row ID");
const boardSchema = z.object({
  columns, groups, order: rowIds, rules: rules.default([]),
  // Each active column can retain one independent set of values per prior type.
  variants: z.record(boardKey, z.array(boardColumnSchema)).optional(),
  cells: z.record(boardKey, rowCells),
  cellAttachments: z.record(boardKey, z.record(boardKey, z.array(attachmentSchema))).optional(),
  membership: z.record(boardKey, boardKey),
});
export type BoardName = z.infer<typeof boardName>;
export type BoardData = z.infer<typeof boardSchema>;
export type BoardColumn = z.infer<typeof boardColumnSchema>;
export type BoardGroup = z.infer<typeof boardGroupSchema>;
export type BoardRule = z.infer<typeof boardRuleSchema>;

// Standalone boards keep spreadsheet values separate from task and project fields.
export const importColumnTypes = new Set([
  "text", "long-text", "person-name", "label", "numbers", "tags", "link", "checkbox", "email", "date",
]);
const importedUpdate = z.strictObject({ body, parentIndex: z.number().int().nonnegative().optional() });
const validReplies = (items: {parentIndex?:number}[]) => items.every(({parentIndex}, index) =>
  parentIndex === undefined || (Number.isInteger(parentIndex) && parentIndex >= 0 && parentIndex < index &&
    items[parentIndex].parentIndex === undefined));
const replyError = "Replies must refer to an earlier top-level update on the same row.";
const importedRow = z.strictObject({
  id: boardKey, groupId: boardKey.optional(), parentId: boardKey.optional(), cells: rowCells,
  updates: z.array(importedUpdate).max(1000).refine(validReplies, replyError).optional(),
});
// Only a server-side edit can attribute an update or archive a row. Imported
// comments keep their original text and have no Castle author or timestamp.
const standaloneRow = importedRow.extend({
  itemAttachments,
  archived: z.boolean().optional(), archivedWithParent: z.boolean().optional(),
  activity: z.array(activitySchema).optional(),
  updates: z.array(importedUpdate.extend({
    id: id.optional(), authorId: id.optional(), authorName: title.optional(), createdAt: timestamp.optional(),
    attachments: z.array(attachmentSchema).max(40).optional(), ...updateFeedback,
  })).max(1000).refine(validReplies, replyError).optional(),
});
// Older clients and snapshots still supply a visibility flag. Board page
// access now determines who can use every board in this workspace.
const boardSharing = z.boolean().default(true).transform((): boolean => true);
const standaloneData = z.strictObject({
  id: z.uuid(), name: title, shared: boardSharing, columns: columns.max(512),
  groups: groups.max(5000).refine(items => items.every(g => /^#[\da-f]{6}$/i.test(g.color)), "Use a hex group color."),
  rows: z.array(importedRow).min(1).max(5000).refine(uniqueIds, "Duplicate row ID"),
});
// A missing target on a preset is repairable in the editor. Enabled user rules
// must resolve their references against the latest workspace before saving.
const automationValue = z.string().trim().min(1).max(1000);
const automation = z.strictObject({
  id: boardKey, name: title, enabled: z.boolean(),
  trigger: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("created") }),
    z.strictObject({ kind: z.literal("changed"), columnId: boardKey.or(z.literal("")), value: automationValue.optional() }),
  ]),
  condition: z.strictObject({ columnId: boardKey, value: automationValue }).optional(),
  action: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("task"), recipientId: id.or(z.literal("")), title, priority: z.enum(priorities),
      dueDays: z.number().int().min(0).max(365), effort: taskInputSchema.shape.effort, groupId: boardKey.optional(),
    }),
    z.strictObject({ kind: z.literal("notify"), recipientId: id, message: automationValue }),
    z.strictObject({ kind: z.literal("move"), groupId: boardKey }),
  ]),
});
const automations = z.array(automation).max(30).refine(uniqueIds, "Duplicate automation ID");
export type StandaloneAutomation = z.infer<typeof automation>;
const standaloneBoard = standaloneData.extend({
  ownerId: id, revision: z.number().int().nonnegative().optional(),
  automations: automations.optional(),
  queuedTasks: z.array(z.strictObject({
    ruleId: boardKey, rowId: boardKey, actorId: id, value: z.string().max(180).optional(),
  })).optional(),
  rows: z.array(standaloneRow).max(5000).refine(uniqueIds, "Duplicate row ID"),
});
export type StandaloneBoard = z.infer<typeof standaloneBoard>;
export type StandaloneRow = z.infer<typeof standaloneRow>;

// Imported updates are append-only and may predate Castle IDs. The generated
// key stays stable when replies arrive or the display order changes.
export function standaloneUpdateId(post:{id?:string}, index:number) {
  return post.id ?? "import-" + index;
}

function defaultBoard(board: BoardName): BoardData {
  const tasks = board === "tasks";
  type Field = [string, string, string, number];
  const hours: Field = ["effort", "Hours", "numbers", 70];
  const progress: Field = ["progress", "Progress", "progress", 94];
  const fields: Field[] = [
    ["name", tasks ? "Task" : "Project", "text", tasks ? 304 : 263],
    ["person", tasks ? "Assignee" : "Owner", "people", 122],
    ["status", "Status", "status", 110],
    ["priority", "Priority", "priority", 102],
    tasks ? ["project", "Project", "connect", 144] : ["members", "Members", "people", 155],
    ["date", tasks ? "Due date" : "Target date", "date", tasks ? 125 : 130],
    ...(tasks ? [hours, progress] : [progress, hours]),
  ];
  return {
    columns: fields.map(([id, name, type, width]) => ({ id, name, type, width, builtin: true })),
    groups: [], cells: {}, membership: {}, order: [], rules: [],
  };
}
export function defaultBoards() {
  return { tasks: defaultBoard("tasks"), projects: defaultBoard("projects") };
}
export const workspaceSchema = z.object({
  accessHistory: z.array(accessEvent).optional(),
  boardMentionIds: z.array(id).optional(),
  taskAssigneeIds: z.array(id).optional(),
  pendingTaskAssignees: z.array(z.strictObject({ id, name: title })).optional(),
  boardParticipants: z.array(employeeSchema.pick({id:true, name:true, initials:true})).optional(),
  invitations: z.array(invitationSchema).default([]),
  mistakes: z.array(mistakeSchema).default([]),
  boards: z.object({
    tasks: boardSchema, projects: boardSchema,
    standalone: z.array(standaloneBoard).refine(uniqueIds, "Duplicate board ID").optional(),
  }).default(defaultBoards),
  viewerId: id, employees: z.array(employeeSchema), projects: z.array(projectSchema),
  tasks: z.array(taskSchema), notifications: z.array(notificationSchema),
  threads: z.array(threadSchema), activity: z.array(activitySchema), settings: settingsSchema,
}).refine((state) => state.employees.some((e) => e.id === state.viewerId), "Workspace viewer is missing")
  .transform(state => {
    // Older snapshots recorded a project instead of the member's team.
    const mistakes = state.mistakes.map(item => ({
      ...item, team: item.team ?? canonicalTeam(state.employees.find(p => p.id === item.memberId)?.team ?? UNASSIGNED_TEAM),
    }));
    return { ...state, mistakes };
  });

export type Employee = z.infer<typeof employeeSchema>;
/** Match a complete @name in a message without treating an email address as a mention. */
export function hasMention(body: string, person: Employee) {
  const tag = "@" + person.name.toLowerCase();
  const text = body.toLowerCase();
  for (let at = text.indexOf(tag); at !== -1; at = text.indexOf(tag, at + tag.length)) {
    if (!/[\p{L}\p{N}_@]$/u.test(text.slice(0, at)) && !/^[\p{L}\p{N}_]/u.test(text.slice(at + tag.length))) {
      return true;
    }
  }
  return false;
}
export type ProjectInput = z.infer<typeof projectInputSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
export type Comment = z.infer<typeof commentSchema>;
export type Activity = z.infer<typeof activitySchema>;
export type Submission = z.infer<typeof submissionSchema>;
export type Subtask = z.infer<typeof subtaskSchema>;
export type TaskInput = z.infer<typeof taskInputSchema>;
export type Task = z.infer<typeof taskSchema>;
export type MistakeInput = z.infer<typeof mistakeInputSchema>;
export type Mistake = Workspace["mistakes"][number];
export type Notification = z.infer<typeof notificationSchema>;
export type DiscussionThread = z.infer<typeof threadSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type Workspace = z.infer<typeof workspaceSchema>;

const demoIdentity = { demoActorId: id.optional() };
const newAttachments = {
  attachmentLinks: z.array(attachmentLinkSchema).max(20).optional(),
  demoFiles: z.array(attachmentSchema).max(20).optional(),
};
const attachmentChanges = { ...newAttachments, removeAttachmentIds: rowIds.optional() };
const updateTarget = { board: boardName.or(z.literal("standalone")), boardId: z.uuid().optional(), rowId: boardKey, ...demoIdentity };
function validateUpdateTarget(input:{board:string;boardId?:string},ctx:z.RefinementCtx) {
  if ((input.board==="standalone") !== (input.boardId!==undefined)) {
    ctx.addIssue({code:"custom",message:"Choose the board that contains this item."});
  }
  if (input.board==="standalone") checkBoardText(input,ctx);
}

// Match the gateway's request limit in preview and demo. PostgreSQL JSONB
// rejects embedded NULs and invalid UTF-16 surrogate sequences.
function checkBoardText(input: unknown, ctx: z.RefinementCtx) {
  const unsupported = (s: string) => s.includes("\0") || /[\uD800-\uDFFF]/u.test(s);
  let invalid = false;
  const json = JSON.stringify(input, (key, value) => {
    if (unsupported(key) || (typeof value === "string" && unsupported(value))) invalid = true;
    return value;
  });
  if (invalid) ctx.addIssue({ code: "custom", message: "Check the encoding. Some text cannot be saved." });
  if (new TextEncoder().encode(json).byteLength > 2 * 1024 * 1024) {
    ctx.addIssue({ code: "custom", message: "The mapped data exceeds 2 MiB. Import fewer rows at a time." });
  }
}
const importBoard = standaloneData.extend({ type: z.literal("importBoard") }).superRefine(checkBoardText);
export type BoardImportCommand = z.infer<typeof importBoard>;

const changeRows = rowIds.min(1).max(5000);
const boardAction = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("setAutomations"), automations }),
  z.strictObject({ kind: z.literal("addColumn"), column: boardColumnSchema }),
  z.strictObject({
    kind: z.literal("updateColumn"), column: boardColumnSchema,
    labelMap: z.record(z.string().min(1).max(180), title).optional(),
  }),
  z.strictObject({ kind: z.literal("moveColumn"), columnId: boardKey, beforeId: boardKey.optional() }),
  z.strictObject({ kind: z.literal("duplicateColumn"), columnId: boardKey }),
  z.strictObject({ kind: z.literal("deleteColumn"), columnId: boardKey }),
  z.strictObject({ kind: z.literal("addGroup"), group: boardGroupSchema }),
  z.strictObject({ kind: z.literal("updateGroup"), group: boardGroupSchema }),
  z.strictObject({ kind: z.literal("moveGroup"), groupId: boardKey, beforeId: boardKey.optional() }),
  z.strictObject({ kind: z.literal("duplicateGroup"), groupId: boardKey }),
  z.strictObject({ kind: z.literal("deleteGroup"), groupId: boardKey }),
  z.strictObject({
    kind: z.literal("saveItem"), rowId: boardKey.optional(), name: cellValue.trim().min(1),
    groupId: boardKey.optional(), parentId: boardKey.optional(), cells: rowCells,
  }),
  z.strictObject({
    kind: z.literal("moveItems"), rowIds: changeRows, groupId: boardKey.optional(), beforeId: boardKey.optional(),
  }),
  z.strictObject({ kind: z.literal("duplicateItems"), rowIds: changeRows }),
  z.strictObject({ kind: z.literal("deleteItems"), rowIds: changeRows }),
  z.strictObject({ kind: z.literal("archiveItems"), rowIds: changeRows }),
  z.strictObject({ kind: z.literal("restoreItems"), rowIds: changeRows }),
  z.strictObject({ kind: z.literal("setCells"), rowIds: changeRows, columnId: boardKey, value: cellValue }),
  z.strictObject({ kind: z.literal("postUpdate"), rowId: boardKey, ...importedUpdate.shape }),
  z.strictObject({ kind: z.literal("duplicateBoard"), id: z.uuid(), name: title }),
  z.strictObject({ kind: z.literal("deleteBoard") }),
]);
export type BoardAction = z.infer<typeof boardAction>;

export const commandSchema = z.discriminatedUnion("type", [
  importBoard,
  z.strictObject({ type: z.literal("createBoard"), id: z.uuid(), name: title, shared: boardSharing }).superRefine(checkBoardText),
  z.strictObject({
    type: z.literal("changeBoard"), boardId: z.uuid(), action: boardAction,
    revision: z.number().int().nonnegative().optional(), ...attachmentChanges,
  }).superRefine((command, ctx) => {
    checkBoardText(command, ctx);
    if (command.action.kind !== "saveItem" &&
        ("attachmentLinks" in command || "demoFiles" in command || "removeAttachmentIds" in command)) {
      ctx.addIssue({ code: "custom", message: "Only an item edit can change its attachments." });
    }
  }),
  z.strictObject({
    type: z.literal("editBoardItem"), boardId: z.uuid(), rowId: boardKey, columnId: boardKey, value: cellValue,
    expectedValue: cellValue.optional(),
  }).superRefine(checkBoardText),
  z.strictObject({
    type: z.literal("addBoardItem"), boardId: z.uuid(), groupId: boardKey.optional(), name: cellValue.trim().min(1),
  }).superRefine(checkBoardText),
  z.strictObject({ type: z.literal("renameBoard"), boardId: z.uuid(), name: title }).superRefine(checkBoardText),
  z.strictObject({ type: z.literal("deactivateMember"), ...accessTarget, ...handoff }),
  z.strictObject({ type: z.literal("removeMember"), ...accessTarget, ...handoff }),
  z.strictObject({ type: z.literal("deleteMember"), ...accessTarget, confirmed: z.literal(true) }),
  z.strictObject({ type: z.literal("reactivateMember"), ...accessTarget }),
  z.strictObject({ type: z.literal("reassignWork"), ...accessTarget, toId: id, expected: transferCounts }),
  z.strictObject({ type: z.literal("setMemberRole"), ...accessTarget, role: z.enum(["Manager", "Employee"]) }),
  z.strictObject({ type: z.literal("grantAdministrator"), ...accessTarget, confirmed: z.literal(true) }),
  z.strictObject({ type: z.literal("revokeAdministrator"), ...accessTarget, confirmed: z.literal(true) }),
  z.strictObject({ type: z.literal("setPageAccess"), ...accessTarget, pageAccess }),
  z.object({ type: z.literal("setMemberTeam"), employeeId: id, team: memberTeam, revision: accessTarget.revision.optional() }).strict(),
  z.object({ type: z.literal("inviteUser"), input: invitationInput.strict() }).strict(),
  z.object({ type: z.literal("revokeInvitation"), invitationId: id }).strict(),
  z.object({ type: z.literal("acceptInvitation"), invitationId: id }).strict(),
  z.object({ type: z.literal("createProject"), input: projectInputSchema.strict(), groupId: boardKey.optional(), cells: rowCells.optional(), ...attachmentChanges, ...demoIdentity }).strict(),
  z.object({ type: z.literal("updateProject"), projectId: id, input: projectInputSchema.partial().strict(), ...attachmentChanges, ...demoIdentity }).strict(),
  z.object({ type: z.literal("setBoardCell"), board: boardName, rowId: boardKey, columnId: boardKey, value: cellValue, ...attachmentChanges, ...demoIdentity }).strict(),
  z.object({ type: z.literal("setBoardColumns"), board: boardName, columns, ...demoIdentity }).strict(),
  z.object({ type: z.literal("changeColumnType"), board: boardName, columnId: boardKey, to: z.enum(columnTypes), ...demoIdentity }).strict(),
  z.object({ type: z.literal("duplicateBoardColumn"), board: boardName, columnId: boardKey, name: title, copyValues: z.boolean(), ...demoIdentity }).strict(),
  z.object({ type: z.literal("setBoardGroups"), board: boardName, groups, ...demoIdentity }).strict(),
  z.object({ type: z.literal("setBoardRules"), board: boardName, rules, ...demoIdentity }).strict(),
  z.object({ type: z.literal("moveBoardRows"), board: boardName, ids: rowIds.min(1), groupId: z.union([boardKey, z.literal("")]).optional(), beforeId: boardKey.optional(), ...demoIdentity }).strict(),
  z.object({ type: z.literal("archiveRows"), board: boardName, ids: rowIds.min(1), archived: z.boolean(), ...demoIdentity }).strict(),
  z.object({ type: z.literal("duplicateRows"), board: boardName, ids: rowIds.min(1), ...demoIdentity }).strict(),
  z.object({ type: z.literal("deleteTasks"), ids: rowIds.min(1), ...demoIdentity }).strict(),
  z.object({ type: z.literal("deleteProjects"), ids: rowIds.min(1), taskIds: rowIds, ...demoIdentity }).strict(),
  z.object({ type: z.literal("createTask"), input: taskInputSchema.strict(), subtasks: z.array(title).max(100).optional(), groupId: boardKey.optional(), cells: rowCells.optional(), ...attachmentChanges, ...demoIdentity }).strict(),
  z.object({ type: z.literal("updateTask"), taskId: id, input: taskInputSchema.partial().strict(), ...attachmentChanges, ...demoIdentity }).strict(),
  z.object({ type: z.literal("toggleSubtask"), taskId: id, subtaskId: id, ...demoIdentity }).strict(),
  z.object({ type: z.literal("editSubtask"), taskId: id, subtaskId: id.optional(), title: title.optional(), ...demoIdentity }).strict()
    .refine(input => input.subtaskId || input.title, "Choose a subtask or provide a title."),
  z.object({ type: z.literal("commentTask"), taskId: id, body, ...demoIdentity }).strict(),
  z.strictObject({ type: z.literal("postUpdate"), ...updateTarget, body, parentId: id.optional(), ...newAttachments }).superRefine(validateUpdateTarget),
  z.strictObject({ type: z.literal("toggleUpdateLike"), ...updateTarget, updateId: id }).superRefine(validateUpdateTarget),
  z.strictObject({ type: z.literal("seeUpdates"), ...updateTarget, updateIds: z.array(id).min(1) }).superRefine(validateUpdateTarget),
  z.object({ type: z.literal("submitTask"), taskId: id, note: body, attachment: filename.optional(), ...newAttachments, ...demoIdentity }).strict(),
  z.object({ type: z.literal("reviewTask"), taskId: id, decision: z.enum(["approve", "changes"]), feedback: z.string().trim().max(8000), ...demoIdentity }).strict(),
  z.object({ type: z.literal("createMistake"), input: mistakeInputSchema.strict(), ...attachmentChanges, ...demoIdentity }).strict(),
  z.object({ type: z.literal("updateMistake"), mistakeId: id, input: mistakeInputSchema.strict(), ...attachmentChanges, ...demoIdentity }).strict(),
  z.object({ type: z.literal("deleteMistake"), mistakeId: id, ...demoIdentity }).strict(),
  z.object({ type: z.literal("readNotification"), notificationId: id, ...demoIdentity }).strict(),
  z.object({ type: z.literal("unreadNotification"), notificationId: id, ...demoIdentity }).strict(),
  z.object({ type: z.literal("readAll"), ...demoIdentity }).strict(),
  z.object({ type: z.literal("updateSettings"), input: settingsSchema.partial().strict(), ...demoIdentity }).strict(),
  z.object({ type: z.literal("createThread"), projectId: id, title, body, attachment: filename.optional(), ...demoIdentity }).strict(),
  z.object({ type: z.literal("replyThread"), threadId: id, body, attachment: filename.optional(), ...demoIdentity }).strict(),
]);
export type Command = z.infer<typeof commandSchema>;
export interface CastleApi {
  getWorkspace(): Promise<Workspace>;
  execute(command: Command): Promise<Workspace>;
}

export const errorEnvelope = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
export const workspaceEnvelope = z.object({ mode: z.enum(["demo", "api"]), localAuth: z.boolean().optional(), workspace: workspaceSchema });
export class CastleError extends Error {
  constructor(message: string, readonly code = "REQUEST_FAILED", readonly status = 400) {
    super(message);
    this.name = "CastleError";
  }
}
