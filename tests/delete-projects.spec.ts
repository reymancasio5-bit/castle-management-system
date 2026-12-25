import { expect, test, type Locator, type Page } from "@playwright/test";
import { selectDemoRole } from "./profile-menu";

const projects = "/#castle/projects";
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const selectOperations = (page: Page) => page.getByLabel("Select Data Operations", { exact: true });
const toolbar = (page: Page) => page.getByRole("group", { name: "Selection actions" });
const actions = (page: Page) => page.getByRole("region", { name: "Actions for Data Operations options" });

test("bulk project deletion counts archived tasks, preserves selection on cancel and persists after reload", async ({ page }, info) => {
  await page.goto("/#castle/work");
  await button(page, "Actions for Statement Task").click();
  await button(page, "Archive").click();
  await button(dialog(page, "Archive 1 task?"), "Archive").click();
  await expect(page.locator("tr[data-row]")).toHaveCount(2);

  await page.goto(projects);
  const first = selectOperations(page);
  const remove = button(toolbar(page), "Delete");
  await first.check();
  await expect(remove).toBeInViewport({ ratio: 1 });
  const toast = page.locator(".castle-toast");
  if (await toast.isVisible()) {
    const notice = await toast.boundingBox();
    const bar = await toolbar(page).boundingBox();
    if (notice && bar) expect(notice.y + notice.height).toBeLessThanOrEqual(bar.y);
    await button(toast, "Dismiss notification").click();
  }
  await page.screenshot({ path: info.outputPath("project-delete-toolbar.png"), animations: "disabled" });
  await remove.click();
  const single = dialog(page, "Delete 1 project?");
  await expect(single).toContainText("Data Operations");
  await expect(single).toContainText("3 tasks");
  await expect(single).toContainText("including archived tasks");
  await expect(single).toContainText("all related updates and unshared files");
  await expect(single).not.toContainText(/mistake/i);
  await expect(single).toContainText("Workspace members and invitations will remain");
  await expect(single).toContainText("This cannot be undone");
  await button(single, "Cancel").click();
  await expect(first).toBeChecked();
  await page.getByLabel("Select Listing Onboarding", { exact: true }).check();
  await remove.click();
  const bulk = dialog(page, "Delete 2 projects?");
  await expect(bulk.getByRole("listitem")).toHaveText(["Data Operations", "Listing Onboarding"]);
  await expect(bulk).toContainText("3 tasks");
  await page.screenshot({ path: info.outputPath("project-delete-confirmation.png"), animations: "disabled" });
  await button(bulk, "Delete").click();
  await expect(bulk).toHaveCount(0);
  await expect(toolbar(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await expect(button(page, "Create Group")).toBeVisible();
  await expect(page.locator("tr[data-row]")).toHaveCount(0);
  await button(page, "Board Menu").click();
  await button(page, "Archived Projects").click();
  await expect(dialog(page, "Archived Projects")).toContainText("No archived projects.");
  await page.keyboard.press("Escape");
  await page.goto("/#castle/work");
  await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
  await expect(page.locator("tr[data-row]")).toHaveCount(0);
  await button(page, "Board Menu").click();
  await button(page, "Archived Tasks").click();
  await expect(dialog(page, "Archived Tasks")).toContainText("No archived tasks.");
});

test("a manager can delete an accessible project from its row menu without deleting other projects", async ({ page }) => {
  await page.goto(projects);
  await selectDemoRole(page, "Manager");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveAttribute("title", "Reyman Casio");
  await expect(page.locator(".bd-item-name")).toHaveText(["Data Operations", "Listing Onboarding"]);
  await button(page, "Actions for Data Operations").click();
  await button(actions(page), "Delete").click();
  const confirm = dialog(page, "Delete 1 project?");
  await expect(confirm).toContainText("Data Operations");
  await button(confirm, "Delete").click();
  await expect(confirm).toHaveCount(0);
  await expect(page.locator(".bd-item-name")).toHaveText(["Listing Onboarding"]);
  await selectDemoRole(page, "Administrator");
  await expect(page.locator(".bd-item-name")).toHaveText(["Listing Onboarding"]);
  await page.reload();
  await expect(page.locator(".bd-item-name")).toHaveText(["Listing Onboarding"]);
});

test("changing the linked tasks in another tab invalidates an open project confirmation", async ({ page, context }) => {
  await page.goto(projects);
  await selectOperations(page).check();
  await button(toolbar(page), "Delete").click();
  const confirm = dialog(page, "Delete 1 project?");
  await expect(confirm).toContainText("3 tasks");
  const other = await context.newPage();
  await other.goto("/#castle/work");
  await button(other, "Actions for Statement Task").click();
  await button(other, "Duplicate").click();
  await expect(button(other, "Statement Task (copy)")).toBeVisible();
  await other.close();
  await expect(confirm.getByRole("alert")).toContainText("The linked tasks have changed.");
  await expect(button(confirm, "Delete")).toBeDisabled();
  await button(confirm, "Cancel").click();
  await button(toolbar(page), "Delete").click();
  await expect(confirm).toContainText("4 tasks");
});

test("project deletion fits mobile dark mode and employees can delete a project", async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(projects);
  const first = selectOperations(page);
  const bar = toolbar(page);
  await first.check();
  for (const width of [700, 390, 320]) {
    await page.setViewportSize({ width, height: 760 });
    await expect(bar).toBeInViewport({ ratio: 1 });
    await expect(button(bar, "Delete")).toBeInViewport({ ratio: 1 });
    expect(await bar.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("project-delete-mobile.png"), animations: "disabled" });
  await button(bar, "Delete").click();
  const confirm = dialog(page, "Delete 1 project?");
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect(button(confirm, "Delete")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("project-delete-mobile-confirmation.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(first).toBeChecked();
  await page.setViewportSize({ width: 1280, height: 760 });
  await selectDemoRole(page, "Employee");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveAttribute("title", "Joey");
  await first.check();
  await expect(button(bar, "Delete")).toBeEnabled();
  await first.uncheck();
  await button(page, "Actions for Data Operations").click();
  await button(actions(page), "Delete").click();
  await expect(confirm).toContainText("3 tasks");
  await button(confirm, "Delete").click();
  await expect(page.locator(".bd-item-name")).toHaveText(["Listing Onboarding"]);
});
