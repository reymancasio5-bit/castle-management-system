// Use a separate fresh disposable database from the HTTP integration checks.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chromium, expect } from "@playwright/test";
import { errorEnvelope } from "../src/lib/domain";
import { openProfileMenu } from "./profile-menu";
import { startTestInbox } from "./smtp-inbox";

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
    async function openPage(hash = "") {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
      page.setDefaultTimeout(20_000);
      await page.route("**/*", route =>
        new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort());
      await page.goto(url.origin + hash);
      assert(new URL(page.url()).origin === url.origin);
      return page;
    }

    step = "opening the administrator setup form";
    const page = await openPage();
    const email = "browser@castle.example";
    const password = randomBytes(7).toString("hex");
    const project = "Browser persistence check";
    await page.getByRole("heading", { name: "Set Up Castle" }).waitFor();
    await page.getByLabel("Full Name").fill("Browser Administrator");
    await page.getByLabel("Email Address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Setup Code", { exact: true }).fill(code);
    step = "creating the first administrator and loading an empty overview";
    await page.getByRole("button", { name: "Create Administrator" }).click();
    await page.getByRole("heading", { name: "Organization Overview" }).waitFor();
    await page.getByText("No projects assigned yet.", { exact: true }).waitFor();
    console.log("Administrator setup and empty overview passed.");

    await page.getByRole("button", { name: "Open Projects", exact: true }).click();
    await page.getByRole("heading", { name: "Projects", level: 1, exact: true }).waitFor();
    await page.getByRole("button", { name: "Create Group", exact: true }).waitFor();
    step = "adding a standalone task through an empty board";
    await page.getByRole("button", { name: "Tasks", exact: true }).click();
    await page.getByRole("heading", { name: "Tasks", level: 1, exact: true }).waitFor();
    await page.getByRole("button", { name: "Create Group", exact: true }).waitFor();
    await page.getByRole("button", { name: "+ Add Task", exact: true }).click();
    assert.equal(await page.getByLabel("Quick project").inputValue(), "");
    await page.getByLabel("New task name").fill("Standalone browser check");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const projectCell = page.getByLabel("Project for Standalone browser check", { exact: true });
    await projectCell.waitFor();
    await page.reload();
    assert.equal(await projectCell.inputValue(), "");
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("heading", { name: "Projects", level: 1, exact: true }).waitFor();
    assert.equal(await page.locator("tr[data-row]").count(), 0);
    console.log("Standalone task creation, reload and empty project list passed.");

    step = "creating the first project";
    await page.getByRole("button", { name: "New Options", exact: true }).click();
    await page.getByRole("button", { name: "New Project", exact: true }).click();
    await page.getByLabel("Project Name").fill(project);
    await page.getByRole("button", { name: "Create Project", exact: true }).click();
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
    assert.equal(await menu.getByLabel("Demo Role").count(), 0);
    await menu.getByRole("button", { name: "Sign Out", exact: true }).waitFor();
    await menu.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("main");
    await settings.getByRole("button", { name: "Sign Out", exact: true }).waitFor();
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
    await mobileMenu.getByRole("button", { name: "Sign Out", exact: true }).click();
    await page.getByRole("heading", { name: "Sign In To Castle" }).waitFor();
    await page.close();

    // A new context starts without the first browser's cookies, local storage or query cache.
    step = "signing in from a new browser context";
    const fresh = await openPage();
    await fresh.getByLabel("Email Address").fill(email);
    await fresh.getByLabel("Password", { exact: true }).fill(password);
    await fresh.getByRole("button", { name: "Sign In", exact: true }).click();
    await fresh.getByRole("heading", { name: "Organization Overview" }).waitFor();
    step = "opening the saved project from the new session";
    await fresh.getByRole("navigation").getByRole("button", { name: "Projects", exact: true }).click();
    await fresh.getByRole("button", { name: project, exact: true }).click();
    await fresh.getByRole("dialog", { name: project }).waitFor();
    console.log("Sign-out, fresh sign-in and saved project details passed.");

    step = "joining a disposable member for the access management screen";
    const guestEmail = "guest@castle.example";
    const post = async (endpoint: string, data: unknown) => {
      const result = await fresh.request.post(url.origin + "/api/" + endpoint, {
        headers: { origin: url.origin, "X-Castle-Request": "workspace" }, data, maxRedirects: 0,
      });
      assert.equal(result.status(), 200);
      return result.json();
    };
    const invite = await post("commands", { type: "inviteUser", input: {
      name: "Temporary Member", email: guestEmail, role: "Employee",
    } });
    const invitationId = invite.workspace.invitations[0].id;
    const { token } = await post("auth", { type: "invitationLink", invitationId });
    const guest = await openPage("/#join/" + encodeURIComponent(token));
    await guest.getByRole("heading", { name: "Join Castle" }).waitFor();
    const joinPassword = guest.getByLabel("Password", { exact: true });
    await expect(joinPassword).toHaveAccessibleDescription("Use 8–15 characters.");
    await expect(joinPassword).toHaveAttribute("minlength", "8");
    await expect(joinPassword).toHaveAttribute("maxlength", "15");
    await guest.getByLabel("Email Address").fill(guestEmail);
    await joinPassword.fill(randomBytes(4).toString("hex"));
    await guest.getByRole("button", { name: "Accept Invitation" }).click();
    await guest.getByRole("heading", {name: "Organization Overview"}).waitFor();
    await expect(guest.getByRole("button", {name: "Invite A User"})).toHaveCount(0);
    await fresh.goto(url.origin + "/#castle/access");
    await fresh.reload();
    step = "deactivating a signed-in member and checking that their browser returns to sign-in";
    await fresh.getByRole("button", {name:"Manage Temporary Member"}).click();
    const dialog = fresh.getByRole("dialog");
    await dialog.getByRole("button", {name:/^Deactivate User/}).click();
    await dialog.getByRole("button", {name:"Deactivate User",exact:true}).click();
    await dialog.waitFor({state:"hidden"});
    await guest.reload();
    await guest.getByRole("heading", {name:"Sign In To Castle"}).waitFor();
    step = "checking server history after removal from the deactivated users tab";
    await fresh.getByRole("link", {name:"Deactivated Users"}).click();
    await fresh.getByRole("button", {name:"Manage Temporary Member"}).click();
    await dialog.getByRole("button", {name:/^Remove User/}).click();
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", {name:"Remove User", exact:true}).click();
    await dialog.waitFor({state:"hidden"});
    await fresh.getByRole("link", {name:"Access History"}).click();
    await fresh.reload();
    for (const action of ["Invited", "Accepted", "Deactivated", "Removed"]) {
      await fresh.getByRole("region", {name:"Access changes"}).getByText(action, {exact:true}).waitFor();
    }
    step = "permanently deleting a removed member and verifying the saved history";
    await fresh.getByRole("link", {name:"Removed Users"}).click();
    await fresh.getByRole("button", {name:"Delete User Temporary Member"}).click();
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", {name:"Delete User", exact:true}).click();
    await fresh.getByText(/No removed users/).waitFor();
    await fresh.reload();
    await fresh.getByText(/No removed users/).waitFor();
    await fresh.getByRole("link", {name:"Access History"}).click();
    const changes = fresh.getByRole("region", {name:"Access changes"});
    await changes.getByText("Deleted", {exact:true}).waitFor();
    await expect(changes).not.toContainText(guestEmail);
    await expect(changes).not.toContainText("Temporary Member");
    console.log("Accepted user management, sign-out, permanent deletion and redacted history passed.");

    step = "requesting a temporary password through the sign-in screen";
    const inbox = await startTestInbox();
    try {
      const recovery = await openPage();
      await recovery.getByRole("button", { name: "Forgot Password?" }).click();
      await recovery.getByLabel("Email Address").fill(email);
      await recovery.getByRole("button", { name: "Email Temporary Password" }).click();
      await recovery.getByRole("status").filter({ hasText: "check your inbox" }).waitFor();
      await expect.poll(() => inbox.messages.length, { timeout: 10_000 }).toBe(1);
      assert.equal(inbox.messages[0].to, email);

      step = "signing in with the emailed password and reloading the required change screen";
      await recovery.getByLabel("Password", { exact: true }).fill(inbox.messages[0].password);
      await recovery.getByRole("button", { name: "Sign In", exact: true }).click();
      const prompt = recovery.getByRole("heading", { name: "Change Your Password" });
      await prompt.waitFor();
      await recovery.reload();
      await prompt.waitFor();

      step = "rejecting mismatched confirmation before saving the new password";
      const replacement = randomBytes(7).toString("hex");
      const confirm = recovery.getByLabel("Confirm New Password");
      const save = recovery.getByRole("button", { name: "Save Password And Continue" });
      await recovery.getByLabel("New Password", { exact: true }).fill(replacement);
      await confirm.fill(replacement + "x");
      await save.click();
      await recovery.getByRole("alert").filter({ hasText: "passwords do not match" }).waitFor();
      await confirm.fill(replacement);
      await save.click();
      await recovery.getByRole("heading", { name: "Organization Overview" }).waitFor();

      step = "signing in with the new password from a clean browser context";
      const returning = await openPage();
      await returning.getByLabel("Email Address").fill(email);
      await returning.getByLabel("Password", { exact: true }).fill(replacement);
      await returning.getByRole("button", { name: "Sign In", exact: true }).click();
      await returning.getByRole("heading", { name: "Organization Overview" }).waitFor();
      console.log("Email recovery, required password change and fresh sign-in passed.");
    } finally { await inbox.close(); }
  } finally {
    await browser.close();
  }
}

verify().catch(() => {
  // Playwright error messages may include the exact text entered in form fields.
  console.error("PostgreSQL browser check failed while " + step + ".");
  process.exitCode = 1;
});
