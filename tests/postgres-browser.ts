// Use a separate fresh disposable database from the HTTP integration checks.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chromium } from "@playwright/test";
import { errorEnvelope } from "../src/lib/domain";
import { openProfileMenu } from "./profile-menu";

let step = "checking CASTLE_TEST_URL and CASTLE_SETUP_CODE";

async function verify() {
  const address = process.env.CASTLE_TEST_URL;
  const code = process.env.CASTLE_SETUP_CODE;
  assert(address && code);
  const url = new URL(address);
  assert(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && ["http:", "https:"].includes(url.protocol)
    && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash);
  step = "verifying a fresh loopback workspace awaiting administrator setup";
  const response = await fetch(url.origin + "/api/workspace", { redirect: "error", cache: "no-store" });
  assert(response.status === 401 && errorEnvelope.parse(await response.json()).error.code === "SETUP_REQUIRED");

  step = "launching the headless browser";
  const edge = process.platform === "win32" && existsSync("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe");
  const browser = await chromium.launch({
    headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? (edge ? "msedge" : "chromium"),
  });
  try {
    async function openPage() {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
      page.setDefaultTimeout(20_000);
      await page.route("**/*", route =>
        new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort());
      await page.goto(url.origin);
      assert(new URL(page.url()).origin === url.origin);
      return page;
    }

    step = "opening the administrator setup form";
    const page = await openPage();
    const email = "browser@castle.example";
    const password = randomBytes(24).toString("hex");
    const project = "Browser persistence check";
    await page.getByRole("heading", { name: "Set up Castle" }).waitFor();
    await page.getByLabel("Full name").fill("Browser Administrator");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Setup code", { exact: true }).fill(code);
    step = "creating the first administrator and loading an empty overview";
    await page.getByRole("button", { name: "Create administrator" }).click();
    await page.getByRole("heading", { name: "Organization overview" }).waitFor();
    await page.getByText("No projects assigned yet.", { exact: true }).waitFor();
    console.log("Administrator setup and empty overview passed.");

    await page.getByRole("button", { name: "Open projects", exact: true }).click();
    await page.getByRole("button", { name: "New project", exact: true }).waitFor();
    step = "adding a standalone task through an empty board";
    await page.getByRole("button", { name: "Tasks", exact: true }).click();
    await page.getByRole("button", { name: "New task", exact: true }).waitFor();
    await page.getByRole("button", { name: "+ Add task", exact: true }).click();
    assert.equal(await page.getByLabel("Quick project").inputValue(), "");
    await page.getByLabel("New task name").fill("Standalone browser check");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const projectCell = page.getByLabel("Project for Standalone browser check", { exact: true });
    await projectCell.waitFor();
    await page.reload();
    assert.equal(await projectCell.inputValue(), "");
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("button", { name: "New project", exact: true }).waitFor();
    assert.equal(await page.locator("tr[data-row]").count(), 0);
    console.log("Standalone task creation, reload and empty project list passed.");

    step = "creating the first project";
    await page.getByRole("button", { name: "New project", exact: true }).click();
    await page.getByLabel("Project name").fill(project);
    await page.getByRole("button", { name: "Create project", exact: true }).click();
    const projectButton = page.getByRole("button", { name: project, exact: true });
    await projectButton.waitFor();
    step = "checking the saved project after a page reload";
    await page.reload();
    await projectButton.waitFor();
    console.log("Project creation and reload passed.");

    step = "checking the account menu and Settings actions";
    const actions = /^(Settings|Sign out|Light|Dark)$/;
    assert.equal(await page.locator(".castle-sidebar").getByRole("button", { name: actions }).count(), 0);
    const menu = await openProfileMenu(page);
    assert.equal(await menu.getByLabel("Demo role").count(), 0);
    await menu.getByRole("button", { name: "Sign out", exact: true }).waitFor();
    await menu.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("main");
    await settings.getByRole("button", { name: "Sign out", exact: true }).waitFor();
    await settings.getByRole("button", { name: "Dark", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await drawer.waitFor();
    assert.equal(await drawer.getByRole("button", { name: actions }).count(), 0);
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    step = "signing out from the mobile profile menu";
    const mobileMenu = await openProfileMenu(page);
    await mobileMenu.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.getByRole("heading", { name: "Sign in to Castle" }).waitFor();
    await page.close();

    // A new context starts without the first browser's cookies, local storage or query cache.
    step = "signing in from a new browser context";
    const fresh = await openPage();
    await fresh.getByLabel("Email address").fill(email);
    await fresh.getByLabel("Password", { exact: true }).fill(password);
    await fresh.getByRole("button", { name: "Sign in", exact: true }).click();
    await fresh.getByRole("heading", { name: "Organization overview" }).waitFor();
    step = "opening the saved project from the new session";
    await fresh.getByRole("navigation").getByRole("button", { name: "Projects", exact: true }).click();
    await fresh.getByRole("button", { name: project, exact: true }).click();
    await fresh.getByRole("dialog", { name: project }).waitFor();
    console.log("Sign-out, fresh sign-in and saved project details passed.");
  } finally {
    await browser.close();
  }
}

verify().catch(() => {
  // Playwright error messages may include the exact text entered in form fields.
  console.error("PostgreSQL browser check failed while " + step + ".");
  process.exitCode = 1;
});
