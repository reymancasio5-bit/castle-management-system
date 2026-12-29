import { readFile } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";

const picker = (form: Locator) => form.getByLabel("Attach files", { exact: true });
const spreadsheet = {
  name: "Totals.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer: Buffer.from([80, 75, 3, 4, 0, 255, 42]),
};
const report = {
  name: "Review.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  buffer: Buffer.from([80, 75, 3, 4, 32, 128, 77]),
};

async function verifyDownload(scope: Locator, file: typeof spreadsheet) {
  const waiting = scope.page().waitForEvent("download");
  await scope.getByRole("button").filter({ hasText: file.name }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe(file.name);
  expect(await readFile(await download.path())).toEqual(file.buffer);
}

test("task details and submissions keep their own files and share them in the Files tab", async ({ page }) => {
  await page.goto("/#castle/work");
  await page.getByRole("button", { name: "New Options" }).click();
  await page.getByRole("button", { name: "New Task", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Create A Task" });
  const title = "Verify settlement totals";
  await editor.getByLabel("Title", { exact: true }).fill(title);
  await editor.getByLabel("Status", { exact: true }).selectOption("In Progress");
  await picker(editor).setInputFiles(spreadsheet);
  await editor.getByRole("button", { name: "Create Task" }).click();
  await expect(editor).toHaveCount(0);
  await page.getByRole("button", { name: title, exact: true }).click();
  const panel = page.getByRole("dialog", { name: title });
  const menu = panel.getByRole("button", { name: "More Item Options" });
  await menu.click();
  await panel.getByRole("button", { name: "Submit For Review" }).click();
  const submissions = panel.getByRole("region", { name: "Submissions" });
  await submissions.getByLabel("Submission Note").fill("Checked against the ledger.");
  await picker(submissions).setInputFiles(report);
  await submissions.getByRole("button", { name: "Submit Work" }).click();
  await expect(submissions.getByRole("article")).toContainText(report.name);

  await page.reload();
  await menu.click();
  await panel.getByRole("button", { name: "Task Details" }).click();
  const details = panel.getByRole("region", { name: "Task details" });
  await expect(details).not.toContainText(report.name);
  await verifyDownload(details, spreadsheet);
  await menu.click();
  await panel.getByRole("button", { name: "Submissions", exact: true }).click();
  await expect(submissions).not.toContainText(spreadsheet.name);
  await verifyDownload(submissions, report);
  await panel.getByRole("button", { name: "Files", exact: true }).click();
  await expect(panel.getByRole("button").filter({ hasText: spreadsheet.name })).toBeVisible();
  await expect(panel.getByRole("button").filter({ hasText: report.name })).toBeVisible();
});

test("project files and a Google Sheets link are available together after reload", async ({ page }) => {
  await page.goto("/#castle/projects");
  await page.getByRole("button", { name: "New Options" }).click();
  await page.getByRole("button", { name: "New Project", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New Project" });
  const name = "Waterfront operations";
  const url = "https://docs.google.com/spreadsheets/d/operations/edit#gid=100";
  await form.getByLabel("Project Name").fill(name);
  await picker(form).setInputFiles(spreadsheet);
  await form.getByRole("button", { name: "Attach link" }).click();
  await form.getByLabel("Document link").fill(url);
  await form.getByRole("button", { name: "Add link" }).click();
  await form.getByRole("button", { name: "Create Project" }).click();
  await expect(form).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name, exact: true }).click();
  const panel = page.getByRole("dialog", { name });
  await panel.getByRole("button", { name: "Files", exact: true }).click();
  await expect(panel.getByRole("link", { name: /Google Sheets/ })).toHaveAttribute("href", url);
  await verifyDownload(panel, spreadsheet);
});

test("mistake evidence survives a status change and is downloadable on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#castle/dashboard");
  const operations = page.getByRole("region", { name: "Property Operations" });
  await operations.getByRole("button", { name: "Mistake Board" }).click();
  await operations.getByRole("button", { name: "Log Mistake" }).click();
  const form = page.getByRole("dialog", { name: "Log Mistake" });
  await form.getByLabel("Mistake Details").fill("Two entries used the same invoice.");
  await picker(form).setInputFiles(report);
  await form.getByRole("button", { name: "Log Mistake" }).click();
  await expect(form).toHaveCount(0);
  const record = operations.getByRole("article").filter({ hasText: report.name });
  await record.getByRole("button", { name: "Edit mistake" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Mistake" });
  await expect(edit).toContainText(report.name);
  await edit.getByLabel("Status").selectOption("Resolved");
  await edit.getByRole("button", { name: "Save Changes" }).click();
  await expect(edit).toHaveCount(0);
  await expect(record).toContainText("Resolved");
  await verifyDownload(record, report);

  await record.getByRole("button", { name: "Edit mistake" }).click();
  await edit.getByRole("button", { name: "Remove " + report.name }).click();
  await edit.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(record).toBeVisible();
  await record.getByRole("button", { name: "Edit mistake" }).click();
  await edit.getByRole("button", { name: "Remove " + report.name }).click();
  await edit.getByRole("button", { name: "Save Changes" }).click();
  await expect(edit).toHaveCount(0);
  await expect(operations.getByRole("article")).not.toContainText(report.name);
});
