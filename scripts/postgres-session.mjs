import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

// One active Vercel tunnel per checkout. A local stop request never sends
// signals to a process identified only by a (possibly recycled) PID.
const file = ".vercel/castle-db.pid";
const current = () => existsSync(file) ? readFileSync(file, "utf8") : "";
const running = () => {
  const pid = Number.parseInt(current(), 10);
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};

export function watchSession(controller) {
  if (running()) throw new Error("A Castle tunnel is already running. Use npm run db:stop before reconnecting.");
  if (existsSync(file)) unlinkSync(file);
  const id = String(process.pid);
  writeFileSync(file, id, { flag: "wx" });
  const monitor = setInterval(() => {
    if (current() !== id) controller.abort();
  }, 500);
  monitor.unref();
  process.on("exit", () => {
    if ([id, id + "-stop"].includes(current())) unlinkSync(file);
  });
}

if (process.argv.includes("--stop")) {
  if (!running()) {
    console.log("No active Castle database tunnel in this folder.");
  } else {
    const id = Number.parseInt(current(), 10);
    writeFileSync(file, id + "-stop");
    for (let i = 0; i < 40 && running(); i++) await delay(250);
    console.log(running() ? "Stop requested. Wait for pending CLI operations to finish." : "Castle database tunnel stopped.");
  }
}
