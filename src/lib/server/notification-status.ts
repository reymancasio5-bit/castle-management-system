import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { CastleError, type Employee, type Notification, type Project, type Task } from "../domain";
import { headers } from "../gateway";
import { workScope } from "../work-access";
import { sessionViewer } from "./auth";
import { transaction } from "./database";
import { databaseFailure, sessionCookie } from "./routes";

type Item = Pick<Notification, "id" | "createdAt" | "read" | "kind"> & {
  projectId: string | null; taskId: string | null; boardId: string | null; rowId: string | null;
};
type Snapshot = {
  accessRevision: number | null;
  viewer: Employee;
  notifications: Item[];
  tasks: (Pick<Task, "id" | "projectId" | "assigneeId"> & { standaloneOwnerId: string | null })[];
  projects: Pick<Project, "id" | "ownerId" | "memberIds">[];
  boards: { id:string; ownerId:string; shared:boolean; rows:{id:string}[] }[];
};

async function readStatus(db: PoolClient, viewerId: string) {
  // A task can move after a notification is sent. Check both the original link
  // and the task's current project, once per linked record in the same snapshot.
  const { rows: [snapshot] } = await db.query<Snapshot>(`
    WITH recipient_items AS (
      SELECT id, project_id AS "projectId", task_id AS "taskId",
        data->>'boardId' AS "boardId", data->>'rowId' AS "rowId",
        data->>'kind' AS kind, data->>'createdAt' AS "createdAt", (data->>'read')::boolean AS "read"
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
    SELECT data AS viewer, (data->>'accessRevision')::integer AS "accessRevision",
      COALESCE((SELECT json_agg(n) FROM recipient_items n), '[]') AS notifications,
      COALESCE((SELECT json_agg(t) FROM linked_tasks t), '[]') AS tasks,
      COALESCE((SELECT json_agg(p) FROM linked_projects p), '[]') AS projects,
      CASE WHEN EXISTS(SELECT FROM recipient_items WHERE "boardId" IS NOT NULL) THEN (
        SELECT COALESCE(json_agg(json_build_object(
          'id', b->>'id', 'ownerId', b->>'ownerId', 'shared', b->'shared',
          'rows', (SELECT COALESCE(json_agg(json_build_object('id', r->>'id')), '[]')
            FROM jsonb_array_elements(b->'rows') r
            WHERE r->>'archived' IS DISTINCT FROM 'true'
              AND r->>'id' IN (SELECT "rowId" FROM recipient_items WHERE "boardId" = b->>'id'))
        )), '[]')
        FROM workspace CROSS JOIN LATERAL jsonb_array_elements(boards->'standalone') b
        WHERE b->>'id' IN (SELECT "boardId" FROM recipient_items)
      ) ELSE '[]'::json END AS boards
    FROM employees WHERE id = $1
  `, [viewerId]);
  if (!snapshot) throw new CastleError("Sign in to open Castle.", "SIGN_IN_REQUIRED", 401);

  const { canRead } = workScope(snapshot.viewer, snapshot.projects, snapshot.tasks.map(task => ({
    ...task, standaloneOwnerId: task.standaloneOwnerId ?? undefined,
  })), snapshot.boards);
  let unread = 0, total = 0;
  let latest: Item | undefined;
  for (const item of snapshot.notifications) {
    if (!canRead(item)) continue;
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
