import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { profileButton, selectDemoRole } from "./profile-menu";

test("the full dashboard is shared while invitations and organization settings stay admin-only", async ({ page }) => {
  await page.goto("/#castle/dashboard");
  await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
  for (const [role, name] of [["Manager", "Reyman Casio"], ["Employee", "Joey"]] as const) {
    await selectDemoRole(page, role);
    await expect(profileButton(page)).toHaveAttribute("title", name);
    await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Review Queue" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Invite A User" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "User Access", exact: true })).toHaveCount(0);
  }
  await page.goto("/#castle/settings");
  await expect(page.getByRole("button", { name: "Organization", exact: true })).toHaveCount(0);
  await selectDemoRole(page, "Administrator");
  await expect(page.getByRole("button", { name: "Organization", exact: true })).toBeVisible();
});

test("old assistant bookmarks open the header panel without simulated answers in demo mode", async ({ page }) => {
  await page.goto("/#castle/assistant");
  const panel = page.getByRole("dialog", { name: "AI Assistant" });
  await expect(panel.getByRole("status")).toContainText("signed-in Castle workspace");
  await expect(panel.getByRole("textbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByRole("button", { name: "AI Assistant", exact: true })).toBeFocused();
});

test("report downloads contain the selected team's matching tasks", async ({ page }) => {
  await page.goto("/#castle/reports");
  await page.locator(".ops-filters").getByRole("combobox", {name:"Team",exact:true}).selectOption("Data Operations Team");
  const status = await page.locator(".ops-filters [aria-live]").innerText();
  const count = Number.parseInt(status,10);
  expect(count).toBeGreaterThan(0);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", {name:"Export CSV"}).click();
  const download = await downloadEvent;
  const path = await download.path();
  expect(path).toBeTruthy();
  const rows = (await readFile(path!, "utf8")).trim().split(/\r?\n/);
  expect(rows).toHaveLength(count + 1);
  for (const row of rows.slice(1)) expect(row).toContain(',"Data Operations Team",');
});

test("profile edits persist across reload and integration state stays explicit", async ({ page }) => {
  await page.goto("/#castle/settings");
  await page.getByLabel("Display Name", {exact:true}).fill("Alex Miller");
  await page.getByRole("button", {name:"Save Profile"}).click();
  await expect(page.getByText("Profile updated.", {exact:true})).toBeVisible();
  await expect(profileButton(page)).toContainText("AM");
  await page.reload();
  await expect(page.getByLabel("Display Name", {exact:true})).toHaveValue("Alex Miller");
  await expect(profileButton(page)).toHaveAttribute("title", /Alex Miller/);
  await page.getByRole("button", {name:"Integrations",exact:true}).click();
  await expect(page.getByRole("heading", {name:"n8n",exact:true})).toBeVisible();
  await expect(page.getByRole("heading", {name:"Plaky",exact:true})).toBeVisible();
  await expect(page.getByText("Not Connected", {exact:true})).toHaveCount(2);
});
