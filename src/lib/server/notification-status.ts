import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { CastleError, type Notification, type Project, type Role, type Task } from "../domain";
import { headers } from "../gateway";
import { taskAccess } from "../task-access";
import { projectAccess } from "../workspace-commands";
import { sessionViewer } from "./auth";
import { transaction } from "./database";
import { databaseFailure, sessionCookie } from "./routes";

type Item = Pick<Notification, "id" | "createdAt" | "read"> & { projectId: string | null; taskId: string | null };
type Snapshot = {
  accessRevision: number | null;
  role: Role;
  notifications: Item[];
  tasks: (Pick<Task, "id" | "projectId" | "assigneeId"> & { standaloneOwnerId: string | null })[];
  projects: Pick<Project, "id" | "ownerId" | "memberIds">[];
};

async function readStatus(db: PoolClient, viewerId: string) {
  // A task can move after a notification is sent. Check both the original link
  // and the task's current project, once per linked record in the same snapshot.
  const { rows: [snapshot] } = await db.query<Snapshot>(`
    WITH recipient_items AS (
      SELECT id, project_id AS "projectId", task_id AS "taskId",
        data->>'createdAt' AS "createdAt", (data->>'read')::boolean AS "read"
      FROM notifications WHERE recipient_id = $1
    ), linked_tasks AS (
      SELECT id, project_id AS "projectId", assignee_id AS "assigneeId",
        data->>'standaloneOwnerId' AS "standaloneOwnerId"
      FROM tasks WHERE id IN (SELECT "taskId" FROM recipient_items)
        AND data->>'archived' IS DISTINCT FROM 'true'
    ), linked_projects AS (
      SELECT id, owner_id AS "ownerId", data->'memberIds' AS "memberIds"
      FROM projects WHERE id IN (
        SELECT "projectId" FROM recipient_items UNION ALL SELECT "projectId" FROM linked_tasks
      ) AND data->>'archived' IS DISTINCT FROM 'true'
    )
    SELECT role, (data->>'accessRevision')::integer AS "accessRevision",
      COALESCE((SELECT json_agg(n) FROM recipient_items n), '[]') AS notifications,
      COALESCE((SELECT json_agg(t) FROM linked_tasks t), '[]') AS tasks,
      COALESCE((SELECT json_agg(p) FROM linked_projects p), '[]') AS projects
    FROM employees WHERE id = $1
  `, [viewerId]);
  if (!snapshot) throw new CastleError("Sign in to open Castle.", "SIGN_IN_REQUIRED", 401);

  const viewer = { id: viewerId, role: snapshot.role };
  const projects = new Set(snapshot.projects.filter(p => projectAccess(viewer, p)).map(p => p.id));
  const tasks = new Set(snapshot.tasks.filter(task => taskAccess({
    ...task, standaloneOwnerId: task.standaloneOwnerId ?? undefined,
  }, viewer.role, viewerId, projects)).map(task => task.id));
  let unread = 0, total = 0;
  let latest: Item | undefined;
  for (const item of snapshot.notifications) {
    if (item.projectId && !projects.has(item.projectId)) continue;
    if (item.taskId && !tasks.has(item.taskId)) continue;
    total++;
    if (!item.read) unread++;
    if (!latest || item.createdAt > latest.createdAt ||
        (item.createdAt === latest.createdAt && item.id > latest.id)) latest = item;
  }
  return { viewerId, unread, total, latestId: latest?.id ?? null, accessRevision: snapshot.accessRevision ?? undefined };
}

export async function notificationStatus(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") {
      throw new CastleError("Notification status is unavailable in this mode.", "NOT_FOUND", 404);
    }
    const cookie = sessionCookie(request);
    const status = await transaction(async db => readStatus(db, await sessionViewer(db, cookie.value)));
    return NextResponse.json(status, { headers });
  } catch (error) { return databaseFailure(error); }
}
