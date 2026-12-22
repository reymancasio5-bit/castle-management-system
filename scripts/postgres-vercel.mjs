import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const project = "castle-management-system";
const site = "https://" + project + ".vercel.app";
const cli = "vercel@69.7.0";

// Use the CLI session for the already-linked project. No shell interpolation,
// passwords on the command line, or dumps of the CLI's secret-setting output.
async function vercel(args, input) {
  const child = spawn(process.execPath, [
    process.env.npm_execpath, "exec", "--yes", "--package=" + cli, "--", "vercel", ...args, "--non-interactive",
  ], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { if (!input) output += chunk; });
  child.stderr.on("data", chunk => { if (!input) process.stderr.write(chunk); });
  child.stdin.on("error", () => {}); // Handle early CLI exits via the exit code.
  child.stdin.end(input);
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  if (code !== 0) throw new Error("Vercel " + args[0] + " failed. Check your CLI login and project permissions.");
  return output;
}

export async function preflight() {
  const { projectName, projectId } = JSON.parse(readFileSync(".vercel/project.json", "utf8"));
  if (projectName !== project || !projectId) throw new Error("Link this folder to the Castle Vercel project first.");
  const remote = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8", windowsHide: true });
  const linked = JSON.parse(await vercel(["project", "inspect", projectId, "--json"]));
  if (linked.id !== projectId || linked.name !== project || !linked.repository?.name ||
      !remote.trim().replace(/\.git$/, "").endsWith("/" + linked.repository.name)) {
    throw new Error("The Vercel project does not match this checkout's GitHub repository.");
  }
  const { files } = JSON.parse(await vercel(["deploy", "--dry", "--json"]));
  if (!files.some(file => file.path === "src/lib/server/postgres-tunnel.ts") ||
      files.some(file => !/^(src\/|public\/|package(-lock)?\.json$|next\.config\.ts$|postcss\.config\.mjs$|tsconfig\.json$)/.test(file.path)
        || /(^|\/)\.env|\.pem$|\.key$/i.test(file.path))) {
    throw new Error("Unexpected upload list. Check .vercelignore with vercel deploy --dry.");
  }
  console.log("Verified Vercel project and source files for %s.", site);
}

export async function publish(secret, signal) {
  console.log("Saving two production secrets on the linked Castle project.");
  await vercel(["env", "set", "--environment", "production", "--type", "secret", "--force", "--file", "-"],
    "CASTLE_DATA_MODE=postgres\nCASTLE_POSTGRES_TUNNEL=" + secret + "\n");
  signal.throwIfAborted();
  console.log("Deploying this checkout to %s.", site);
  await vercel(["deploy", "--prod", "--yes", "--force", "--with-cache"]);
  // An initialized Castle database runs a query on accounts before this 401.
  for (let i = 0; i < 10; i++) {
    signal.throwIfAborted();
    const response = await fetch(site + "/api/workspace", {
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (response?.status === 401 && (await response.json().catch(() => null))?.error?.code === "SIGN_IN_REQUIRED") {
      console.log("Verified Castle sign-in against PostgreSQL at %s.", site);
      return true;
    }
    await delay(3000, undefined, { signal });
  }
  console.error("Deployment finished, but the database check failed. Check the Vercel runtime logs. The tunnel is still open.");
  return false;
}
