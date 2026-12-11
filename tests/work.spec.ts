import { test, expect, type Page } from "@playwright/test";

const taskTitle = "Review the supplier agreement";

async function showTask(page: Page) {
  await page.getByRole("textbox", { name: "Search tasks" }).fill(taskTitle);
  await page.getByRole("button", { name: new RegExp(taskTitle) }).click();
  return page.getByRole("dialog", { name: taskTitle });
}

test("an employee creates, filters and submits a task and a manager reviews the submission", async ({ page }) => {
  await page.goto("/#castle/work");
  await page.getByRole("combobox", { name: "Demo role", exact: true }).selectOption({ label: "Employee" });
  const work = page.getByRole("heading", { name: "My work", exact: true });
  await expect(work).toBeVisible();
  await page.getByRole("button", { name: "New task" }).click();
  const editor = page.getByRole("dialog", { name: "Create a task" });
  await editor.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await editor.getByRole("textbox", { name: "Title", exact: true }).fill(taskTitle);
  await editor.getByLabel("Description").fill("Read the agreement and return the proposed amendments.");
  await editor.getByRole("combobox", { name: "Project", exact: true }).selectOption({ label: "Automations" });
  await editor.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await editor.getByLabel("Estimated hours").fill("3");
  await editor.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(editor).toHaveCount(0);

  await page.getByRole("textbox", { name: "Search tasks" }).fill(taskTitle);
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("Low");
  await expect(page.getByText("No matching tasks")).toBeVisible();
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await page.getByRole("button", { name: "Kanban", exact: true }).click();
  let detail = await showTask(page);
  await detail.getByRole("button", { name: "Submissions", exact: true }).click();
  await detail.getByLabel("Submission note").fill("Reviewed all terms and highlighted two amendments.");
  await detail.getByLabel("Demo attachment name").fill("supplier-review.pdf");
  await detail.getByRole("button", { name: "Submit work", exact: true }).click();
  await expect(detail.getByText("In Review", { exact: true })).toBeVisible();
  await expect(detail.getByText("supplier-review.pdf", { exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await detail.getByRole("button", { name: "Close Task details" }).click();

  await page.getByRole("combobox", { name: "Demo role", exact: true }).selectOption({ label: "Manager" });
  detail = await showTask(page);
  await detail.getByRole("button", { name: "Submissions", exact: true }).click();
  await expect(detail.getByRole("button", { name: "Request changes" })).toBeDisabled();
  await detail.getByLabel("Feedback").fill("All requested amendments are included.");
  await detail.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(detail.getByText("Done", { exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "Details", exact: true }).click();
  await expect(detail.getByText("All requested amendments are included.", { exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "Close Task details" }).click();
  await page.reload();
  detail = await showTask(page);
  await expect(detail.getByText("Done", { exact: true })).toBeVisible();
});
