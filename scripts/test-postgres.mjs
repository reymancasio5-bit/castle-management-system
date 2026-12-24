// Exercise the production routes against new PostgreSQL schemas. Never point
// the tests at the user's actual workspace or reuse their setup code.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { migrate } from "./migrate.mjs";

async function freePort() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return String(port);
}

async function check(db, test) {
  const schema = "castle_test_" + randomBytes(12).toString("hex");
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set("options", "-csearch_path=" + schema);
  const port = await freePort();
  const env = {
    ...process.env, CASTLE_DATA_MODE: "postgres", DATABASE_URL: url.href, CASTLE_POSTGRES_TUNNEL: "",
    CASTLE_SETUP_CODE: randomBytes(24).toString("hex"), CASTLE_ICE_SERVERS: "[]", CASTLE_TURN_SECRET: "",
    CASTLE_TEST_URL: "http://127.0.0.1:" + port,
    // Never run provider calls with a developer's credentials.
    OPENAI_API_KEY: "",
    // Never use the real SMTP account, even if it is configured in .env.local.
    CASTLE_SMTP_HOST: "127.0.0.1", CASTLE_SMTP_PORT: await freePort(),
    CASTLE_SMTP_USER: "", CASTLE_SMTP_PASSWORD: "", CASTLE_SMTP_FROM: "sender@castle.example",
  };
  const run = args => spawn(process.execPath, args, { env, windowsHide: true, stdio: "inherit" });
  await db.query("CREATE SCHEMA " + schema);
  let server;
  try {
    const probe = new pg.Client({ connectionString: url.href });
    await probe.connect();
    try {
      const check = await probe.query("SELECT current_schema() AS name");
      if (check.rows[0]?.name !== schema) throw new Error("PostgreSQL test schema was not selected.");
    } finally {
      await probe.end();
    }
    await migrate(url.href);
    server = run(["--import", "./tests/ai-transport.mjs", "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", port]);
    for (let i = 0; ; i++) {
      if (i >= 80 || server.exitCode !== null) throw new Error("Test server did not start.");
      const response = await fetch(env.CASTLE_TEST_URL + "/api/workspace").catch(() => null);
      if (response) {
        await response.body?.cancel();
        break;
      }
      await delay(250);
    }
    const child = run(["--import", "tsx", test]);
    const [status] = await once(child, "exit");
    if (status !== 0) throw new Error("Failed " + test);
  } finally {
    if (server && server.exitCode === null) {
      const stopped = once(server, "exit");
      server.kill();
      await stopped;
    }
    // This identifier is generated here. Only remove the schema created by this run.
    await db.query("DROP SCHEMA " + schema + " CASCADE");
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL for a local PostgreSQL database.");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(process.env.DATABASE_URL).hostname)) {
    throw new Error("Use a local database to run the PostgreSQL tests.");
  }
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    if (!process.argv.includes("--messenger")) {
      await check(db, "tests/postgres.integration.ts");
      await check(db, "tests/postgres-browser.ts");
    }
    await check(db, "tests/messenger-browser.ts");
  } finally {
    await db.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
