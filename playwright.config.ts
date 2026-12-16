import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

const baseURL = process.env.CASTLE_TEST_URL ?? "http://127.0.0.1:3100";
const localEdge = process.platform === "win32" && existsSync("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe");

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  workers: 2,
  reporter: "list",
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL ?? (localEdge ? "msedge" : "chromium"),
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    env: { CASTLE_DATA_MODE: "demo" },
    command: "npm run start -- --hostname 127.0.0.1 --port 3100",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
});
