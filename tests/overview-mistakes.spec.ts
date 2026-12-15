import { expect, test, type Page } from "@playwright/test";
import { createSeed } from "../src/lib/seed";

async function openBoard(page: Page, role: "Manager" | "Employee") {
  await page.getByRole("combobox", { name: "Demo role", exact: true }).selectOption(role);
  await expect(page.getByRole("heading", { name: role === "Manager" ? "Team overview" : "My overview" })).toBeVisible();
  await page.getByRole("button", { name: "Mistake Board", exact: true }).click();
}

async function logMistake(page: Page, member: string, detail: string) {
  await page.getByRole("button", { name: "Log mistake", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Log mistake" });
  await form.getByLabel("Responsible member").selectOption({ label: member });
  await form.getByLabel("Root cause detail").fill(detail);
  await form.getByRole("button", { name: "Log mistake", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText(detail, { exact: true })).toBeVisible();
}

test("employees see their own mistakes and admins retain all records, profiles and management controls", async ({ page }) => {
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
  await expect(page.getByText(ahl, { exact: true })).toHaveCount(0);
  await expect(edit).toHaveCount(1);
  await edit.click();
  const form = page.getByRole("dialog", { name: "Edit mistake" });
  const member = form.getByLabel("Responsible member");
  await expect(member).toHaveValue("e3");
  await expect(member.getByRole("option")).toHaveCount(1);
  await form.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("combobox", { name: "Demo role", exact: true }).selectOption("Administrator");
  await expect(page.getByRole("heading", { name: "Organization overview" })).toBeVisible();
  await expect(page.locator(".roster-card")).toHaveCount(7);
  await expect(page.getByRole("button", { name: "Invite a user" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Employee performance" })).toBeVisible();
  await page.getByRole("button", { name: "View operations" }).click();
  await expect(page.getByRole("region", { name: "Property operations" })).toBeFocused();
  await page.getByRole("button", { name: "Mistake Board", exact: true }).click();
  await expect(edit).toHaveCount(2);
  await expect(page.getByText(ahl, { exact: true })).toBeVisible();
});

test("admin can manage tasks and mistakes in a project without membership", async ({ page }) => {
  const workspace = createSeed();
  const onboarding = workspace.projects[1];
  onboarding.ownerId = "e6";
  onboarding.memberIds = ["e6", "e7"];
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.goto("/#castle/dashboard");
  const operations = page.getByRole("region", { name: "Property operations" });
  await operations.getByRole("button", { name: "Add task" }).click();
  const task = page.getByRole("dialog", { name: "Create a task" });
  await task.getByLabel("Project").selectOption(onboarding.id);
  await task.getByLabel("Assignee").selectOption("e6");
  await task.getByLabel("Title").fill("Verify listing address");
  await task.getByRole("button", { name: "Create task" }).click();
  await expect(operations.getByRole("table")).toContainText("Verify listing address");
  await operations.getByLabel("Filter by member").selectOption("e6");
  await expect(operations.locator("tbody tr")).toHaveCount(1);
  await operations.getByRole("button", { name: "Mistake Board" }).click();
  await operations.getByRole("button", { name: "Log mistake" }).click();
  const form = page.getByRole("dialog", { name: "Log mistake" });
  await form.getByLabel("Project").selectOption(onboarding.id);
  await form.getByLabel("Responsible member").selectOption("e6");
  await form.getByLabel("Root cause detail").fill("Listing address was incomplete.");
  await form.getByRole("button", { name: "Log mistake" }).click();
  await operations.getByRole("button", { name: "Edit mistake" }).click();
  const edit = page.getByRole("dialog", { name: "Edit mistake" });
  await edit.getByLabel("Status").selectOption("Resolved");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(operations.getByRole("article")).toContainText("Resolved");
  await openBoard(page, "Manager");
  await expect(operations.getByText("Listing address was incomplete.")).toHaveCount(0);
  await operations.getByRole("button", { name: "Task Register" }).click();
  await expect(operations.getByRole("table")).not.toContainText("Verify listing address");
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
  await form.getByLabel("Repeat issue").selectOption("yes");
  await form.getByLabel("Status").selectOption("Resolved");
  await form.getByLabel("Evidence / closure link").fill(evidence);
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).toHaveCount(0);

  await page.reload();
  await openBoard(page, "Manager");
  await edit.click();
  await expect(form.getByLabel("Severity")).toHaveValue("High");
  await expect(form.getByLabel("Repeat issue")).toHaveValue("yes");
  await expect(form.getByLabel("Status")).toHaveValue("Resolved");
  await expect(form.getByLabel("Evidence / closure link")).toHaveValue(evidence);
  page.once("dialog", dialog => dialog.accept());
  await form.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText(detail, { exact: true })).toHaveCount(0);
  await expect(edit).toHaveCount(0);
});
