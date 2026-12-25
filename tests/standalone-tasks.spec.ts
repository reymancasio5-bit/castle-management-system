import { expect, test, type Page } from "@playwright/test";
import { createSeed } from "../src/lib/seed";
import { selectDemoRole } from "./profile-menu";

const work = "/#castle/work";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const projectFor = (page: Page, name: string) => page.getByLabel("Project for " + name, { exact: true });

async function openEmptyBoard(page: Page) {
  const seed = createSeed();
  seed.projects = [];
  seed.tasks = [];
  seed.activity = [];
  seed.notifications = [];
  await page.addInitScript(state => {
    const key = "castle.synthetic-workspace.v2";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state));
  }, seed);
  await page.goto(work);
  await expect(button(page, "Create Group")).toBeVisible({ timeout: 15_000 });
}

test("an empty manual group offers quick assignment without creating a project", async ({ page }, info) => {
  await page.setViewportSize({ width: 1911, height: 871 });
  await openEmptyBoard(page);
  await button(page, "Create Group").click();
  await page.getByLabel("Group Name").fill("Random Task");
  await button(page, "Add Group").click();
  const table = page.getByRole("table", { name: "Random Task tasks" });
  const add = table.getByRole("button", { name: /Add task/i });
  await expect(add).toBeVisible();
  await page.screenshot({ path: info.outputPath("no-project-board.png"), animations: "disabled" });
  await add.click();
  await expect(table.getByLabel("Quick project")).toHaveValue("");
  await expect(table.getByLabel("Quick project").locator("option:checked")).toHaveText("No project");
  await table.getByLabel("New task name").fill("Check guest arrival");
  await table.getByLabel("Quick assignee").selectOption({ label: "Joey" });
  await page.screenshot({ path: info.outputPath("assign-task.png"), animations: "disabled" });
  await table.getByRole("button", { name: "Add", exact: true }).click();
  const assignee = table.getByLabel("Assignee for Check guest arrival");
  await expect(assignee).toHaveValue("e3");
  await page.reload();
  await expect(assignee).toHaveValue("e3");
  await expect(projectFor(page, "Check guest arrival")).toHaveValue("");
  await page.goto("/#castle/projects");
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await expect(button(page, "Create Group")).toBeVisible();
  await expect(page.locator("tr[data-row]")).toHaveCount(0);
  await page.goto(work);
  await selectDemoRole(page, "Manager");
  await expect(button(page, "Open profile menu")).toHaveAttribute("title", "Reyman Casio");
  await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
  // Grouping is saved per viewer. Other accounts open the status groups by default.
  const sharedAssignee = page.getByLabel("Assignee for Check guest arrival", { exact: true });
  await expect(sharedAssignee).toHaveValue("e3");
  await selectDemoRole(page, "Employee");
  await expect(button(page, "Open profile menu")).toHaveAttribute("title", "Joey");
  await expect(projectFor(page, "Check guest arrival")).toBeEnabled();
  await sharedAssignee.selectOption({ label: "Ahl" });
  await expect(sharedAssignee).toHaveValue("e4");
});

test("the full editor creates a standalone task before any project exists", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEmptyBoard(page);
  await button(page, "New Options").click();
  await button(page, "New Task").click();
  const form = page.getByRole("dialog", { name: "Create A Task" });
  const project = form.getByLabel("Project", { exact: true });
  await expect(project).toHaveValue("");
  await expect(project.locator("option:checked")).toHaveText("No project");
  await form.getByLabel("Title", { exact: true }).fill("Review calendar");
  await form.getByLabel("Assignee", { exact: true }).selectOption({ label: "Ahl" });
  await expect(form.getByRole("button", { name: "Create Task" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("standalone-mobile.png"), animations: "disabled" });
  await form.getByRole("button", { name: "Create Task" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByLabel("Assignee for Review calendar")).toHaveValue("e4");
  await page.reload();
  await expect(projectFor(page, "Review calendar")).toHaveValue("");
});

test("a project can be linked and removed later from the same task", async ({ page }) => {
  await page.goto(work);
  await button(page, "New Options").click();
  await button(page, "New Task").click();
  const form = page.getByRole("dialog", { name: "Create A Task" });
  await form.getByLabel("Title", { exact: true }).fill("Verify keys");
  await form.getByLabel("Project", { exact: true }).selectOption({ label: "No project" });
  await form.getByRole("button", { name: "Create Task" }).click();
  const project = projectFor(page, "Verify keys");
  await expect(project).toHaveValue("");
  await project.selectOption({ label: "Data Operations" });
  await expect(project).toHaveValue("p1");
  await page.reload();
  await expect(project).toHaveValue("p1");
  await project.selectOption({ label: "No project" });
  await expect(project).toHaveValue("");
  await page.reload();
  await expect(project).toHaveValue("");
  await button(page, "Filter").click();
  await page.getByRole("combobox", { name: "Project", exact: true }).selectOption({ label: "No project" });
  await expect(page.locator("tr[data-row]")).toHaveCount(1);
  await expect(project).toHaveValue("");
});
