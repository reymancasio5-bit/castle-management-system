import { expect, test, type Page } from "@playwright/test";
import { createSeed } from "../src/lib/seed";
import { selectDemoRole } from "./profile-menu";

async function openBoard(page: Page, role: "Manager" | "Employee") {
  await selectDemoRole(page, role);
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveAttribute("title", role === "Manager" ? "Reyman Casio" : "Joey");
  await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
  await page.getByRole("button", { name: "Mistake Board", exact: true }).click();
}

async function logMistake(page: Page, member: string, detail: string) {
  await page.getByRole("button", { name: "Log Mistake", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Log Mistake" });
  await form.getByLabel("Responsible Member").selectOption({ label: member });
  await form.getByLabel("Mistake Details").fill(detail);
  await form.getByRole("button", { name: "Log Mistake", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText(detail, { exact: true })).toBeVisible();
}

for (const width of [1440, 390]) {
  test(`operations buttons stay in place and mistakes save without projects at ${width}px`, async ({ page }) => {
    const workspace = { ...createSeed(), projects: [], tasks: [], activity: [], notifications: [] };
    await page.setViewportSize({ width, height: 900 });
    await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
    await page.goto("/#castle/dashboard");
    const operations = page.getByRole("region", { name: "Property Operations" });
    const layout = () => operations.locator("header").evaluate(header =>
      Array.from(header.querySelectorAll("button"), b => [b.offsetLeft, b.offsetTop, b.offsetWidth, b.offsetHeight]));
    await expect(operations.getByRole("button", { name: "Add Task" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const taskLayout = await layout();

    await operations.getByRole("button", { name: "Mistake Board" }).click();
    const log = operations.getByRole("button", { name: "Log Mistake" });
    await expect(log).toBeVisible();
    expect(await layout()).toEqual(taskLayout);
    await log.click();
    const form = page.getByRole("dialog", { name: "Log Mistake" });
    await expect(form.getByLabel(/project|task/i)).toHaveCount(0);
    await expect(form.getByLabel("Responsible Member")).toHaveValue(workspace.viewerId);
    await form.getByLabel("Mistake Details").fill("Duplicate payment recorded.");
    await form.getByRole("button", { name: "Log Mistake" }).click();
    await expect(form).toHaveCount(0);
    await page.reload();
    await operations.getByRole("button", { name: "Mistake Board" }).click();
    const record = operations.getByRole("article");
    await expect(record).toContainText("Duplicate payment recorded.");
    await expect(record).toContainText("Data Operations Team");
    await record.getByRole("button", { name: "Edit mistake" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Mistake" });
    await edit.getByLabel("Status").selectOption("Resolved");
    await edit.getByRole("button", { name: "Save Changes" }).click();
    await expect(record).toContainText("Resolved");
    await operations.getByRole("button", { name: "Task Register" }).click();
    await expect(operations.getByText("No tasks assigned yet.")).toBeVisible();
  });
}

test("members can log mistakes with both Tasks and Projects disabled", async ({ page }) => {
  const workspace = createSeed();
  workspace.viewerId = "e3";
  workspace.employees[2].pageAccess = { work: false, projects: false };
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.goto("/#castle/dashboard");
  await expect(page.getByRole("button", { name: "Add Task" })).toHaveCount(0);
  await logMistake(page, "Joey", "A receipt was missed.");
});

test("employees can edit other members’ mistakes while invitations remain admin-only", async ({ page }) => {
  await page.goto("/#castle/dashboard");
  await openBoard(page, "Manager");
  const joey = "The statement omitted a fee.";
  const ahl = "A listing used an outdated description.";
  await logMistake(page, "Joey", joey);
  await logMistake(page, "Ahl", ahl);
  const edit = page.getByRole("button", { name: "Edit mistake", exact: true });
  await expect(edit).toHaveCount(2);

  await openBoard(page, "Employee");
  await expect(page.getByText(joey, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Invite A User" })).toHaveCount(0);
  await expect(edit).toHaveCount(2);
  const record = page.getByRole("article").filter({ hasText: ahl });
  await record.getByRole("button", { name: "Edit mistake" }).click();
  const form = page.getByRole("dialog", { name: "Edit mistake" });
  const member = form.getByLabel("Responsible Member");
  await expect(member).toHaveValue("e4");
  await member.selectOption("e6");
  await form.getByRole("button", { name: "Save Changes" }).click();
  await expect(record).toContainText("Echo");

  await selectDemoRole(page, "Administrator");
  await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
  await expect(page.locator(".roster-card")).toHaveCount(7);
  await expect(page.getByRole("button", { name: "Invite A User" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Employee Performance" })).toBeVisible();
  await page.getByRole("button", { name: "View Operations" }).click();
  await expect(page.getByRole("region", { name: "Property Operations" })).toBeFocused();
  await page.getByRole("button", { name: "Mistake Board", exact: true }).click();
  await expect(edit).toHaveCount(2);
  await expect(record).toContainText("Echo");
});

test("admin can manage a project task and record an independent mistake for another team", async ({ page }) => {
  const workspace = createSeed();
  const onboarding = workspace.projects[1];
  onboarding.ownerId = "e6";
  onboarding.memberIds = ["e6", "e7"];
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.goto("/#castle/dashboard");
  const operations = page.getByRole("region", { name: "Property Operations" });
  await operations.getByRole("button", { name: "Add Task" }).click();
  const task = page.getByRole("dialog", { name: "Create A Task" });
  await task.getByLabel("Project").selectOption(onboarding.id);
  await task.getByLabel("Assignee").selectOption("e6");
  await task.getByLabel("Title").fill("Verify listing address");
  await task.getByRole("button", { name: "Create Task" }).click();
  await expect(operations.getByRole("table")).toContainText("Verify listing address");
  await operations.getByLabel("Filter by member").selectOption("e6");
  await expect(operations.locator("tbody tr")).toHaveCount(1);
  await operations.getByRole("button", { name: "Mistake Board" }).click();
  await operations.getByRole("button", { name: "Log Mistake" }).click();
  const form = page.getByRole("dialog", { name: "Log Mistake" });
  await expect(form.getByLabel("Project")).toHaveCount(0);
  await form.getByLabel("Responsible Member").selectOption("e6");
  await form.getByLabel("Mistake Details").fill("Listing address was incomplete.");
  await form.getByRole("button", { name: "Log Mistake" }).click();
  await expect(operations.getByRole("article")).toContainText("Onboarding Team");
  await operations.getByRole("button", { name: "Edit mistake" }).click();
  const edit = page.getByRole("dialog", { name: "Edit mistake" });
  await edit.getByLabel("Status").selectOption("Resolved");
  await edit.getByRole("button", { name: "Save Changes" }).click();
  await expect(operations.getByRole("article")).toContainText("Resolved");
  await openBoard(page, "Manager");
  await expect(operations.getByText("Listing address was incomplete.")).toBeVisible();
  await operations.getByRole("button", { name: "Task Register" }).click();
  await expect(operations.getByRole("table")).toContainText("Verify listing address");
});

test("resolution details and evidence persist until a mistake is deleted", async ({ page }) => {
  await page.goto("/#castle/dashboard");
  await openBoard(page, "Manager");
  const detail = "Two receipts were counted twice.";
  const evidence = "https://example.org/corrected-statement";
  await logMistake(page, "Joey", detail);
  const edit = page.getByRole("button", { name: "Edit mistake", exact: true });
  const form = page.getByRole("dialog", { name: "Edit mistake" });
  await edit.click();
  await form.getByLabel("Severity").selectOption("High");
  await form.getByLabel("Repeat Issue").selectOption("yes");
  await form.getByLabel("Status").selectOption("Resolved");
  await form.getByLabel("Evidence / closure link").fill(evidence);
  await form.getByRole("button", { name: "Save Changes" }).click();
  await expect(form).toHaveCount(0);

  await page.reload();
  await openBoard(page, "Manager");
  await edit.click();
  await expect(form.getByLabel("Severity")).toHaveValue("High");
  await expect(form.getByLabel("Repeat Issue")).toHaveValue("yes");
  await expect(form.getByLabel("Status")).toHaveValue("Resolved");
  await expect(form.getByLabel("Evidence / closure link")).toHaveValue(evidence);
  page.once("dialog", dialog => dialog.accept());
  await form.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText(detail, { exact: true })).toHaveCount(0);
  await expect(edit).toHaveCount(0);
});
