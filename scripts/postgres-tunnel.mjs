import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";
import pg from "pg";
import WebSocket from "ws";
import { postgresStream, tunnelPoolConfig } from "../src/lib/server/postgres-tunnel.ts";
import { startBridge } from "./postgres-bridge.mjs";
import { createIdentity } from "./postgres-certs.mjs";
import { cloudflared } from "./cloudflared.mjs";
import { watchSession } from "./postgres-session.mjs";

const deploy = process.argv.includes("--deploy");
const controller = new AbortController();
const { signal } = controller;
process.once("SIGINT", () => controller.abort());
process.once("SIGTERM", () => controller.abort());

// Read the local file without exporting DATABASE_URL or CASTLE_SETUP_CODE
// to cloudflared, npm, the Vercel CLI or the terminal.
async function localDatabase() {
  const env = parseEnv(await readFile(".env.local", "utf8"));
  const url = new URL(env.DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost"].includes(url.hostname) || !url.password || url.search || url.hash) {
    throw new Error("Expected a password-protected local DATABASE_URL without query options.");
  }
  const login = {
    user: decodeURIComponent(url.username), database: decodeURIComponent(url.pathname.slice(1)),
    password: decodeURIComponent(url.password),
  };
  const port = Number(url.port || 5432);
  const db = new pg.Client({ ...login, host: "127.0.0.1", port, connectionTimeoutMillis: 5000 });
  try {
    await db.connect();
    const { rows: [role] } = await db.query("SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls AS privileged FROM pg_roles WHERE rolname = current_user");
    if (!role || role.privileged) throw new Error("Use the dedicated Castle database role.");
    if (!(await db.query("SELECT 1 FROM accounts LIMIT 1")).rowCount) throw new Error("Set up Castle locally before sharing.");
  } finally {
    await db.end();
  }
  return { login, port };
}

const encode = settings => Buffer.from(JSON.stringify(settings)).toString("base64url");

async function verify(settings, localUrl) {
  const config = tunnelPoolConfig(encode(settings));
  if (localUrl) config.stream = () => postgresStream(localUrl.replace("http:", "ws:") + "/postgres", settings.token);
  const pool = new pg.Pool(config);
  let shutdownError;
  pool.on("error", error => { shutdownError = error; });
  try {
    const result = await pool.query("SELECT 1 FROM accounts LIMIT 1");
    if (result.rowCount !== 1) throw new Error("Castle account check failed.");
    // Check that pg can acquire the same idle TLS connection for a later request.
    await pool.query("SELECT 1");
  } finally {
    // pg.Pool.end() can resolve before a closing client flushes its TLS frames.
    const removed = pool.idleCount ? new Promise(resolve => pool.once("remove", resolve)) : null;
    await pool.end();
    if (removed) await removed;
  }
  if (shutdownError) throw shutdownError;
}

function verifyDenial(origin) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(origin.replace("https:", "wss:") + "/postgres", { handshakeTimeout: 8000 });
    socket.once("unexpected-response", (request, response) => {
      response.destroy();
      request.destroy();
      if (response.statusCode === 403) resolve();
      else reject(new Error("Tunnel not ready", { cause: { code: "HTTP " + response.statusCode } }));
    });
    socket.once("error", reject);
    socket.once("open", () => {
      socket.terminate();
      reject(new Error("Anonymous WebSocket upgrade was accepted."));
    });
  });
}

async function quickTunnel(url, credentials, run) {
  signal.throwIfAborted();
  const child = spawn(await cloudflared(), ["tunnel", "--no-autoupdate", "--protocol", "http2", "--url", url], {
    stdio: ["ignore", "ignore", "pipe"], windowsHide: true,
  });
  const stop = () => child.kill();
  process.once("exit", stop);
  signal.addEventListener("abort", stop, { once: true });
  let ended = false;
  const closed = new Promise(resolve => {
    const finish = () => { ended = true; resolve(); };
    child.once("exit", finish);
    child.once("error", finish);
  });
  let origin;
  createInterface({ input: child.stderr }).on("line", line => {
    if (!origin) {
      origin = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)?.[0];
      if (origin) console.log("Checking DNS for %s.", new URL(origin).hostname);
    }
  });
  try {
    let reason = "waiting for a hostname";
    let nextReport = 0;
    // Cloudflare can register a connector minutes before publishing its DNS.
    // Keep the original process alive so a retry doesn't reset that wait.
    const deadline = Date.now() + 25 * 60_000;
    while (Date.now() < deadline && !ended && !signal.aborted) {
      if (origin) {
        const settings = { ...credentials, origin };
        try {
          await verifyDenial(origin);
          await verify(settings);
        } catch (error) {
          reason = error.cause?.code ?? error.code ?? "waiting for a verified PostgreSQL connection";
          if (Date.now() >= nextReport) {
            console.log("Waiting for Cloudflare (%s). Keep this window open while DNS is published.", reason);
            nextReport = Date.now() + 30_000;
          }
          await delay(4000, undefined, { signal });
          continue;
        }
        console.log("Verified the PostgreSQL query over Cloudflare and anonymous access denial.");
        signal.throwIfAborted();
        if (ended) throw new Error("Cloudflare stopped before deployment.");
        await run(encode(settings), closed);
        return;
      }
      await Promise.race([closed, delay(1000, undefined, { signal })]);
    }
    throw new Error("Cloudflare stopped or timed out (" + reason + ").");
  } finally {
    stop();
    process.off("exit", stop);
    signal.removeEventListener("abort", stop);
  }
}

async function main() {
  if (deploy) watchSession(controller);
  const { login, port } = await localDatabase();
  const server = createIdentity("castle-postgres.local");
  const client = createIdentity("castle-client.local");
  const token = randomBytes(32).toString("base64url");
  const credentials = { ...login, token, ca: server.cert, ...client };
  const bridge = await startBridge({ port, token, ...server, clientCert: client.cert });
  try {
    await verify({ ...credentials, origin: "https://local-test.trycloudflare.com" }, bridge.url);
    console.log("Verified local PostgreSQL through the mutually authenticated bridge.");
    if (process.argv.includes("--local")) return;
    const vercel = deploy ? await import("./postgres-vercel.mjs") : null;
    if (vercel) await vercel.preflight();
    console.log("Starting a temporary Cloudflare Quick Tunnel.");
    await quickTunnel(bridge.url, credentials, async (secret, closed) => {
      if (!vercel) return;
      await vercel.publish(secret, signal);
      console.log("Keep this PC awake. Press Ctrl+C to stop or use npm run db:stop in another terminal.");
      await closed;
      if (!signal.aborted) throw new Error("Cloudflare stopped. Run npm run db:vercel again.");
    });
  } finally {
    await bridge.close();
  }
}

main().catch(error => {
  if (signal.aborted) return;
  // URL parser errors can contain a password. Avoid logging raw errors.
  console.error("Castle tunnel failed.", error.constructor === Error ? error.message : error.code || error.name);
  process.exitCode = 1;
});
