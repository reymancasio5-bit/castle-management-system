import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const local = "http://127.0.0.1:3000";
const client = join(process.env.LOCALAPPDATA ?? "", "Castle", "Tools", "cloudflared-2026.12.1.exe");
const checksum = "a2d069c637a199e208a83fc38247ae7cccd128d90d2335ed74f31224cb83db3b";
const buildIdPath = new URL("../.next/BUILD_ID", import.meta.url);

async function checkCastle(origin, buildId) {
  const get = path => fetch(origin + path, { redirect: "error", signal: AbortSignal.timeout(8000) });
  const home = await get("/");
  if (home.status !== 200 || !(await home.text()).includes(buildId)) {
    throw new Error("Castle's production build was not available.");
  }
  const workspace = await get("/api/workspace");
  if (workspace.status !== 401 || (await workspace.json()).error?.code !== "SIGN_IN_REQUIRED") {
    throw new Error("Could not confirm that Castle requires sign-in.");
  }
}

async function main() {
  const buildId = (await readFile(buildIdPath, "utf8")).trim();
  if (!buildId) throw new Error("Build Castle before starting the tunnel.");
  if (createHash("sha256").update(await readFile(client)).digest("hex") !== checksum) {
    throw new Error("The Cloudflare download does not match the verified Windows release.");
  }
  await checkCastle(local, buildId);
  console.log("Verified the Cloudflare client, local production build and sign-in requirement.");
  if (process.argv.includes("--check")) return;

  console.log("Opening a free Cloudflare Quick Tunnel. Press Ctrl+C to stop sharing.");
  const tunnel = spawn(client, ["tunnel", "--no-autoupdate", "--protocol", "http2", "--url", local], {
    stdio: ["ignore", "ignore", "pipe"], windowsHide: true,
  });
  const stop = () => tunnel.kill();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("exit", stop);
  let address;
  const log = createInterface({ input: tunnel.stderr });
  log.on("line", line => {
    address ??= line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)?.[0];
  });
  const closed = new Promise((resolve, reject) => {
    tunnel.once("error", reject);
    tunnel.once("exit", resolve);
  });

  try {
    // Cloudflare may take several minutes to publish a Quick Tunnel's DNS record.
    const deadline = Date.now() + 20 * 60_000;
    let reportAt = 0;
    let reason = "Cloudflare did not provide an address.";
    while (Date.now() < deadline && tunnel.exitCode === null && !tunnel.killed) {
      await Promise.race([closed, delay(address ? 10_000 : 1000, undefined, { ref: false })]);
      if (tunnel.exitCode !== null || tunnel.killed) break;
      if (!address) continue;
      try {
        await checkCastle(address, buildId);
      } catch (error) {
        reason = error.cause?.code ?? error.message;
        if (Date.now() >= reportAt) {
          console.log("Waiting for Cloudflare HTTPS verification (%s).", reason);
          reportAt = Date.now() + 60_000;
        }
        continue;
      }
      console.log("Castle is ready at %s\nSign in there and copy the invitation from User access.", address);
      await closed;
      return;
    }
    if (!tunnel.killed) throw new Error(`No verified public link. ${reason} Closing this tunnel.`);
  } finally {
    stop();
  }
}

main().catch(error => {
  console.error(error.cause?.message ?? error.message);
  process.exitCode = 1;
});
