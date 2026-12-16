import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import pg from "pg";

const directory = new URL("../db/migrations/", import.meta.url);

export async function migrate(connectionString) {
  if (!connectionString) throw new Error("Set DATABASE_URL in .env.local or the server environment.");
  const db = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(hashtext('castle_migrations'))");
    await db.query(`CREATE TABLE IF NOT EXISTS castle_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const name of (await readdir(directory)).filter(path => /^\d+_.+\.sql$/.test(path)).sort()) {
      const sql = (await readFile(new URL(name, directory), "utf8")).replaceAll("\r\n", "\n");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const applied = await db.query("SELECT checksum FROM castle_migrations WHERE name = $1", [name]);
      if (applied.rowCount) {
        if (applied.rows[0].checksum !== checksum) throw new Error("Changed migration: " + name);
        continue;
      }
      await db.query(sql);
      await db.query("INSERT INTO castle_migrations(name, checksum) VALUES ($1, $2)", [name, checksum]);
      console.log("Applied", name);
    }
    await db.query("COMMIT");
    console.log("Castle database is up to date.");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
}

if (import.meta.main) {
  migrate(process.env.DATABASE_URL).catch(error => {
    console.error("Migration failed.", error.code ?? "", error.message);
    process.exitCode = 1;
  });
}
