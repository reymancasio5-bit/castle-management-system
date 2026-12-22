import "server-only";
import { isDeepStrictEqual } from "node:util";
import { Pool, type PoolClient } from "pg";
import { CastleError, workspaceSchema, type Workspace } from "../domain";
import { tunnelPoolConfig } from "./postgres-tunnel";

// Keep a single pool across Next.js dev reloads. Do not connect during builds.
const runtime = globalThis as typeof globalThis & { castlePool?: Pool };
export function database() {
  if (!runtime.castlePool) {
    const tunnel = process.env.CASTLE_POSTGRES_TUNNEL;
    const connectionString = process.env.DATABASE_URL;
    if (!tunnel && !connectionString) throw new CastleError("Configure DATABASE_URL for Castle.", "SETUP_ERROR", 503);
    runtime.castlePool = new Pool({
      ...(tunnel ? tunnelPoolConfig(tunnel) : {
        connectionString, max: 8, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000,
      }),
      statement_timeout: 15000, idle_in_transaction_session_timeout: 15000,
    });
    runtime.castlePool.on("error", () => console.error("Castle lost an idle PostgreSQL connection."));
  }
  return runtime.castlePool;
}

export async function transaction<T>(operation: (db: PoolClient) => Promise<T>) {
  const db = await database().connect();
  let discard = false;
  // pg removes its idle error listener while a client is checked out.
  const disconnected = () => { discard = true; };
  db.on("error", disconnected);
  try {
    await db.query("BEGIN");
    const result = await operation(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    if (!discard) {
      try { await db.query("ROLLBACK"); } catch { discard = true; }
    }
    throw error;
  } finally {
    db.off("error", disconnected);
    db.release(discard);
  }
}

export async function lockWorkspace(db: PoolClient) {
  // Writers load their snapshot in a new statement AFTER acquiring the lock.
  // READ COMMITTED then sees the last committed writer, even after a wait.
  const lock = await db.query("SELECT singleton FROM workspace FOR UPDATE");
  if (!lock.rowCount) throw new CastleError("Run the Castle database migrations.", "SETUP_ERROR", 503);
}

// These identifiers are fixed server constants, never client values. Parents
// precede dependants in write order to preserve foreign keys.
const collections = [
  "employees", "projects", "tasks", "invitations", "mistakes", "threads", "activity", "notifications",
] as const;

const readSql = `SELECT organization, team_name, boards,
  ${collections.map(table =>
    `(SELECT coalesce(jsonb_agg(data ORDER BY seq ${table === "employees" ? "ASC" : "DESC"}), '[]') FROM ${table}) AS ${table}`
  ).join(",\n  ")}
  FROM workspace`;

// A single statement reads every collection from one consistent snapshot.
// No viewer identity or personal preferences are stored in the shared settings.
export async function loadWorkspace(db: PoolClient): Promise<Workspace> {
  const { rows: [row] } = await db.query(readSql);
  const owner = row?.employees[0];
  if (!owner) throw new CastleError("Create your administrator account first.", "SETUP_REQUIRED", 401);
  const result = workspaceSchema.safeParse({
    ...row, viewerId: owner.id,
    settings: {
      organization: row.organization, teamName: row.team_name, displayName: owner.name, email: owner.email,
      emailNotifications: owner.emailNotifications ?? true, desktopNotifications: owner.desktopNotifications ?? false,
    },
  });
  if (!result.success) throw new CastleError("Castle could not read the stored workspace.", "INVALID_WORKSPACE", 500);
  return result.data;
}

export async function saveWorkspace(db: PoolClient, previous: Workspace | null, next: Workspace, deletedTaskIds: string[] = []) {
  const state = workspaceSchema.parse(next);
  const deleted = new Set(deletedTaskIds);
  if (!previous || previous.settings.organization !== state.settings.organization ||
      previous.settings.teamName !== state.settings.teamName || !isDeepStrictEqual(previous.boards, state.boards)) {
    await db.query("UPDATE workspace SET organization = $1, team_name = $2, boards = $3",
      [state.settings.organization, state.settings.teamName, state.boards]);
  }

  for (const table of collections) {
    const existing = new Map<string, { id: string; taskId?: string }>();
    for (const item of previous?.[table] ?? []) existing.set(item.id, item);
    const changed = state[table].filter(item => {
      const old = existing.get(item.id);
      existing.delete(item.id);
      return !isDeepStrictEqual(old, item);
    });
    if (changed.length) {
      // New employees append to the directory. Other new records appear first.
      if (table !== "employees") changed.reverse();
      await db.query(`INSERT INTO ${table} (data) SELECT value FROM jsonb_array_elements($1::jsonb)
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`, [JSON.stringify(changed)]);
    }
    if (table === "tasks") {
      // Never infer task deletion from a filtered response. Only the exact
      // IDs in the authorized command can be removed, after their dependants.
      if (existing.size !== deleted.size || [...existing.keys()].some(id => !deleted.has(id))) {
        throw new Error("Unexpected task deletion");
      }
    } else if (existing.size) {
      const dependants = (table === "notifications" || table === "activity") &&
        [...existing.values()].every(item => item.taskId && deleted.has(item.taskId));
      if (table !== "mistakes" && !dependants) throw new Error("Unexpected record deletion");
      await db.query(`DELETE FROM ${table} WHERE id = ANY($1::text[])`, [[...existing.keys()]]);
    }
  }
  if (deleted.size) await db.query("DELETE FROM tasks WHERE id = ANY($1::text[])", [deletedTaskIds]);
  return state;
}
