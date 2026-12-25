import { test, expect } from "@playwright/test";
import { createSeed } from "../src/lib/seed";
import { selectDemoRole } from "./profile-menu";

test("larger registers paginate, navigate past weeks and clear filters", async ({ page }) => {
  const workspace = createSeed();
  workspace.viewerId = "e2";
  workspace.tasks = Array.from({ length: 20 }, (_, i) => ({
    ...workspace.tasks[i % 3], id: "register-" + i, title: "Property inspection " + i,
    createdAt: new Date(2026, 4, 20 - i, 12).toISOString(),
  }));
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.goto("/#castle/dashboard");
  const panel = page.getByRole("region", { name: "Property Operations" });
  const rows = panel.locator("tbody tr");
  await expect(rows).toHaveCount(18);
  await panel.getByRole("button", { name: "Earlier assignments" }).click();
  await expect(panel.getByText("May 7 – May 13, 2026")).toBeVisible();
  await panel.getByRole("button", { name: "Next page" }).click();
  await expect(rows).toHaveCount(2);
  await panel.getByRole("searchbox").fill("register-12");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Property inspection 12");
  await panel.getByRole("button", { name: "Reset Filters" }).click();
  await expect(rows).toHaveCount(18);
  await expect(rows.first()).toContainText("Property inspection 0");
});

test("filters narrow assignments without hiding profiles and task changes reach all views", async ({ page }) => {
  await page.goto("/#castle/dashboard");
  await selectDemoRole(page, "Manager");
  const operations = page.getByRole("region", { name: "Property Operations" });
  const chart = operations.getByRole("region", { name: "Daily Task Throughput" });
  const table = operations.getByRole("table");
  const queue = operations.getByRole("region", { name: "Active queue" });
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await chart.getByRole("button", { name: /Ahl/ }).click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(queue).toContainText("Listing Creation Task");
  await expect(operations.getByLabel("Filter by member")).toHaveValue("e4");
  await expect(page.locator(".roster-card")).toHaveCount(7);
  await operations.getByLabel("Filter by status").selectOption("Done");
  await expect(operations.getByText("No tasks match these filters.")).toBeVisible();
  await operations.getByRole("button", { name: "Reset Filters" }).click();
  await operations.getByRole("searchbox").fill("statement");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await queue.getByRole("button", { name: "Statement Task", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Statement Task" });
  const options = drawer.getByRole("button", { name: "More Item Options" });
  await options.click();
  await drawer.getByRole("button", { name: "Start Work" }).click();
  await options.click();
  await expect(drawer.getByRole("button", { name: "Submit For Review" })).toBeVisible();
  await drawer.getByRole("button", { name: "Close updates" }).click();
  await expect(table).toContainText("In Progress");
  await expect(page.locator(".roster-card").filter({ hasText: "Joey" })).toContainText("In Progress");
  await operations.getByRole("button", { name: "Reset Filters" }).click();
  await selectDemoRole(page, "Employee");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveAttribute("title", "Joey");
  await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(table).toContainText("Statement Task");
  await expect(table).toContainText("Listing Creation Task");
  await operations.getByLabel("Filter by member").selectOption("e3");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table).toContainText("In Progress");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table.getByRole("button", { name: "Statement Task", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("completed work is recorded in the register and stays out of the active queue", async ({ page }) => {
  await page.goto("/#castle/dashboard");
  await selectDemoRole(page, "Manager");
  await page.getByRole("button", { name: "Add Task", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Create A Task" });
  await form.getByLabel("Title").fill("Audit statement totals");
  await form.getByLabel("Status").selectOption("Done");
  await form.getByRole("button", { name: "Create Task" }).click();
  const row = page.getByRole("table", { name: "Task register" }).locator("tbody tr").last();
  await expect(row).toContainText("Audit statement totals");
  await expect(row.locator("td").nth(5)).not.toHaveText("—");
  await expect(page.getByRole("region", { name: "Active queue" })).not.toContainText("Audit statement totals");
  await row.getByRole("button", { name: "Edit Audit statement totals" }).click();
  const editor = page.getByRole("dialog", { name: "Edit Task" });
  await editor.getByLabel("Status").selectOption("To Do");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("region", { name: "Active queue" })).toContainText("Audit statement totals");
});
