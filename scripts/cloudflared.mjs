import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function cloudflared() {
  const client = join(process.env.LOCALAPPDATA ?? "", "Castle", "Tools", "cloudflared-2026.12.1.exe");
  const checksum = "a2d069c637a199e208a83fc38247ae7cccd128d90d2335ed74f31224cb83db3b";
  if (createHash("sha256").update(await readFile(client)).digest("hex") !== checksum) {
    throw new Error("The Cloudflare download does not match the verified Windows release.");
  }
  return client;
}
