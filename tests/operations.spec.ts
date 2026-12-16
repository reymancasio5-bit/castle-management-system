import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { profileButton, selectDemoRole } from "./profile-menu";

test("dashboard and organization settings track the selected demo role", async ({ page }) => {
  await page.goto("/#castle/dashboard");
  await expect(page.getByRole("heading", { name: "Organization overview" })).toBeVisible();
  await selectDemoRole(page, "Manager");
  await expect(page.getByRole("heading", { name: "Team overview" })).toBeVisible();
  await selectDemoRole(page, "Employee");
  await expect(page.getByRole("heading", { name: "My overview" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "My submissions" })).toBeVisible();
  await page.goto("/#castle/settings");
  await expect(page.getByRole("button", { name: "Organization", exact: true })).toHaveCount(0);
  await selectDemoRole(page, "Administrator");
  await expect(page.getByRole("button", { name: "Organization", exact: true })).toBeVisible();
});

test("a supplier assignment can be cancelled or confirmed before it appears in shared work", async ({ page }) => {
  await page.goto("/#castle/assistant");
  const suggest = page.getByRole("button", { name: "Assign a supplier review to Joey for Friday" });
  await suggest.click();
  const proposal = page.locator(".ops-proposal").last();
  await expect(proposal).toContainText("Joey");
  await expect(proposal.getByRole("listitem")).toHaveCount(3);
  await proposal.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(proposal).toContainText("Assignment cancelled");
  await suggest.click();
  await proposal.getByRole("button", { name: "Confirm assignment" }).click();
  await expect(proposal).toContainText("Task added to the project");
  await page.goto("/#castle/work");
  await page.getByRole("textbox", {name:"Search tasks"}).fill("Supplier review");
  await expect(page.getByText("Supplier review", { exact:true })).toHaveCount(1);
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
  await page.getByLabel("Display name", {exact:true}).fill("Alex Miller");
  await page.getByRole("button", {name:"Save profile"}).click();
  await expect(page.getByText("Profile updated.", {exact:true})).toBeVisible();
  await expect(profileButton(page)).toContainText("AM");
  await page.reload();
  await expect(page.getByLabel("Display name", {exact:true})).toHaveValue("Alex Miller");
  await expect(profileButton(page)).toHaveAttribute("title", /Alex Miller/);
  await page.getByRole("button", {name:"Integrations",exact:true}).click();
  await expect(page.getByRole("heading", {name:"n8n",exact:true})).toBeVisible();
  await expect(page.getByRole("heading", {name:"Plaky",exact:true})).toBeVisible();
  await expect(page.getByText("Not connected", {exact:true})).toHaveCount(2);
});
