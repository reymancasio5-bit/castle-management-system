import { z } from "zod";

export const roles = ["Administrator", "Manager", "Employee"] as const;
export const priorities = ["Low", "Medium", "High"] as const;
export const statuses = ["To Do", "In Progress", "Blocked", "In Review", "Done"] as const;
export type Role = (typeof roles)[number];
export type Priority = (typeof priorities)[number];
export type Status = (typeof statuses)[number];
export type TaskStatus = Status;
export type DataMode = "demo" | "api";

const id = z.string().trim().min(1).max(120);
const title = z.string().trim().min(1, "Enter a title").max(180);
const body = z.string().trim().min(1, "Enter a message").max(8000);
const timestamp = z.string().datetime({ offset: true });
const date = z.string().date("Choose a valid date");
const filename = z.string().trim().min(1).max(255);
const invitationInput = z.object({
  name: title, email: z.string().trim().email().toLowerCase(),
  role: z.enum(["Manager", "Employee"]), projectId: id.optional(),
});
const invitationSchema = invitationInput.extend({
  id, createdAt: timestamp, status: z.enum(["Pending", "Accepted", "Revoked"]),
});
export const employeeSchema = z.object({
  id, name: title, role: z.enum(roles), title, team: title, email: z.string().email(),
  initials: z.string().min(1).max(6), color: z.string(),
  emailNotifications: z.boolean().optional(), desktopNotifications: z.boolean().optional(),
});
export const projectSchema = z.object({
  id, name: title, description: z.string(), ownerId: id, memberIds: z.array(id),
  targetDate: date, color: z.string(),
});
const attachmentSchema = z.object({ id, name: filename, size: z.string(), createdAt: timestamp });
const commentSchema = z.object({
  id, authorId: id, body, createdAt: timestamp, attachments: z.array(attachmentSchema).optional(),
});
const activitySchema = z.object({
  id, actorId: id, text: z.string(), createdAt: timestamp,
  projectId: id.optional(), taskId: id.optional(),
});
const submissionSchema = z.object({
  id, authorId: id, note: body, createdAt: timestamp, attachment: filename.optional(),
});
const subtaskSchema = z.object({ id, title, done: z.boolean() });
export const taskInputSchema = z.object({
  title, description: z.string().trim().max(8000), projectId: id, assigneeId: id,
  priority: z.enum(priorities), dueDate: date,
  effort: z.number().finite().positive("Estimate must be greater than zero").max(1000),
  status: z.enum(statuses),
});
export const TaskInputSchema = taskInputSchema;
export const taskSchema = taskInputSchema.extend({
  id, subtasks: z.array(subtaskSchema), comments: z.array(commentSchema),
  attachments: z.array(attachmentSchema), activity: z.array(activitySchema),
  submissions: z.array(submissionSchema), createdAt: timestamp, updatedAt: timestamp,
  completedAt: timestamp.optional(),
});
const notificationSchema = z.object({
  id, recipientId: id, kind: z.enum(["Assignment", "Mention", "Reminder", "Review request"]),
  title, body, read: z.boolean(), createdAt: timestamp, taskId: id.optional(), projectId: id.optional(),
});
const threadSchema = z.object({
  id, projectId: id, title, authorId: id, body, createdAt: timestamp,
  comments: z.array(commentSchema), attachments: z.array(attachmentSchema),
});
export const settingsSchema = z.object({
  displayName: title, email: z.string().email(), organization: title, teamName: title,
  emailNotifications: z.boolean(), desktopNotifications: z.boolean(),
});
export const workspaceSchema = z.object({
  invitations: z.array(invitationSchema).default([]),
  viewerId: id, employees: z.array(employeeSchema), projects: z.array(projectSchema),
  tasks: z.array(taskSchema), notifications: z.array(notificationSchema),
  threads: z.array(threadSchema), activity: z.array(activitySchema), settings: settingsSchema,
}).refine((state) => state.employees.some((e) => e.id === state.viewerId), "Workspace viewer is missing");

export type Employee = z.infer<typeof employeeSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
export type Comment = z.infer<typeof commentSchema>;
export type Activity = z.infer<typeof activitySchema>;
export type Submission = z.infer<typeof submissionSchema>;
export type Subtask = z.infer<typeof subtaskSchema>;
export type TaskInput = z.infer<typeof taskInputSchema>;
export type Task = z.infer<typeof taskSchema>;
export type Notification = z.infer<typeof notificationSchema>;
export type DiscussionThread = z.infer<typeof threadSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type Workspace = z.infer<typeof workspaceSchema>;

const demoIdentity = { demoActorId: id.optional() };
export const commandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("inviteUser"), input: invitationInput.strict() }).strict(),
  z.object({ type: z.literal("revokeInvitation"), invitationId: id }).strict(),
  z.object({ type: z.literal("acceptInvitation"), invitationId: id }).strict(),
  z.object({ type: z.literal("createTask"), input: taskInputSchema.strict(), subtasks: z.array(title).max(100).optional(), ...demoIdentity }).strict(),
  z.object({ type: z.literal("updateTask"), taskId: id, input: taskInputSchema.partial().strict(), ...demoIdentity }).strict(),
  z.object({ type: z.literal("toggleSubtask"), taskId: id, subtaskId: id, ...demoIdentity }).strict(),
  z.object({ type: z.literal("commentTask"), taskId: id, body, ...demoIdentity }).strict(),
  z.object({ type: z.literal("submitTask"), taskId: id, note: body, attachment: filename.optional(), ...demoIdentity }).strict(),
  z.object({ type: z.literal("reviewTask"), taskId: id, decision: z.enum(["approve", "changes"]), feedback: z.string().trim().max(8000), ...demoIdentity }).strict(),
  z.object({ type: z.literal("readNotification"), notificationId: id, ...demoIdentity }).strict(),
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
export const workspaceEnvelope = z.object({ mode: z.enum(["demo", "api"]), workspace: workspaceSchema });
export class CastleError extends Error {
  constructor(message: string, readonly code = "REQUEST_FAILED", readonly status = 400) {
    super(message);
    this.name = "CastleError";
  }
}
