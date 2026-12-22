import { expect, test } from "@playwright/test";
import { selectDemoRole } from "./profile-menu";

test("selecting tasks supports cancel and a confirmed permanent deletion", async ({ page }, info) => {
  await page.goto("/#castle/work");
  const first = page.getByLabel("Select Statement Task", { exact: true });
  const second = page.getByLabel("Select Listing Creation Task", { exact: true });
  const toolbar = page.getByRole("group", { name: "Selection actions" });
  const remove = toolbar.getByRole("button", { name: "Delete", exact: true });
  await first.check();
  await expect(remove).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("task-delete-toolbar.png"), animations: "disabled" });
  await remove.click();
  const confirmation = page.getByRole("dialog", { name: "Delete 1 task?" });
  await expect(confirmation).toContainText("Statement Task");
  await expect(confirmation).toContainText("This cannot be undone");
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(first).toBeChecked();
  await second.check();
  await remove.click();
  const bulk = page.getByRole("dialog", { name: "Delete 2 tasks?" });
  await expect(bulk.getByRole("listitem")).toHaveText(["Statement Task", "Listing Creation Task"]);
  await page.screenshot({ path: info.outputPath("task-delete-confirmation.png"), animations: "disabled" });
  await bulk.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(toolbar).toHaveCount(0);
  await expect(page.locator("tr[data-row]")).toHaveCount(1);
  await page.reload();
  await expect(page.locator("tr[data-row]")).toHaveCount(1);
  await expect(page.locator(".bd-item-name")).toHaveText("Cleaning Coordination Task");
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("button", { name: "Archived tasks" }).click();
  await expect(page.getByRole("dialog", { name: "Archived tasks" })).toContainText("No archived tasks.");
});

test("the toolbar fits small screens in dark mode and employees cannot delete tasks", async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#castle/work");
  const first = page.getByLabel("Select Statement Task", { exact: true });
  const toolbar = page.getByRole("group", { name: "Selection actions" });
  const remove = toolbar.getByRole("button", { name: "Delete", exact: true });
  await first.check();
  for (const width of [700, 390, 320]) {
    await page.setViewportSize({ width, height: 760 });
    await expect(toolbar).toBeInViewport({ ratio: 1 });
    await expect(remove).toBeInViewport({ ratio: 1 });
    expect(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("task-delete-mobile.png"), animations: "disabled" });
  await remove.click();
  await expect(page.getByRole("dialog", { name: "Delete 1 task?" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(first).toBeChecked();
  await page.setViewportSize({ width: 1280, height: 760 });
  await selectDemoRole(page, "Employee");
  await expect(page.getByRole("heading", { name: "My work" })).toBeVisible();
  await first.check();
  await expect(toolbar).toBeVisible();
  await expect(remove).toHaveCount(0);
  await page.getByRole("button", { name: "Actions for Statement Task" }).click();
  await expect(page.getByRole("region", { name: "Actions for Statement Task options" })
    .getByRole("button", { name: "Delete" })).toHaveCount(0);
});
