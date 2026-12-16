import "server-only";
import { isDeepStrictEqual } from "node:util";
import { Pool, type PoolClient } from "pg";
import { CastleError, workspaceSchema, type Workspace } from "../domain";

// Keep a single pool across Next.js dev reloads. Do not connect during builds.
const runtime = globalThis as typeof globalThis & { castlePool?: Pool };
export function database() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new CastleError("Configure DATABASE_URL for Castle.", "SETUP_ERROR", 503);
  if (!runtime.castlePool) {
    runtime.castlePool = new Pool({
      connectionString, max: 8, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000,
      statement_timeout: 15000, idle_in_transaction_session_timeout: 15000,
    });
    runtime.castlePool.on("error", () => console.error("Castle lost an idle PostgreSQL connection."));
  }
  return runtime.castlePool;
}

export async function transaction<T>(operation: (db: PoolClient) => Promise<T>) {
  const db = await database().connect();
  let discard = false;
  try {
    await db.query("BEGIN");
    const result = await operation(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    try { await db.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally {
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

export async function saveWorkspace(db: PoolClient, previous: Workspace | null, next: Workspace) {
  const state = workspaceSchema.parse(next);
  if (!previous || previous.settings.organization !== state.settings.organization ||
      previous.settings.teamName !== state.settings.teamName || !isDeepStrictEqual(previous.boards, state.boards)) {
    await db.query("UPDATE workspace SET organization = $1, team_name = $2, boards = $3",
      [state.settings.organization, state.settings.teamName, state.boards]);
  }

  for (const table of collections) {
    const existing = new Map<string, unknown>();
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
    if (existing.size) {
      // Only mistake deletion is a supported command. A filtered projection
      // accidentally passed here must never remove hidden records.
      if (table !== "mistakes") throw new Error("Unexpected record deletion");
      await db.query("DELETE FROM mistakes WHERE id = ANY($1::text[])", [[...existing.keys()]]);
    }
  }
  return state;
}
