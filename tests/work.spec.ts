import { test, expect, type Page } from "@playwright/test";
import { selectDemoRole } from "./profile-menu";

const taskTitle = "Review the supplier agreement";

async function showTask(page: Page) {
  await page.getByRole("textbox", { name: "Search tasks" }).fill(taskTitle);
  await page.getByRole("button", { name: new RegExp("^" + taskTitle) }).click();
  return page.getByRole("dialog", { name: taskTitle });
}

test("an employee creates, filters and submits a task and a manager reviews the submission", async ({ page }) => {
  await page.goto("/#castle/work");
  await selectDemoRole(page, "Employee");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveAttribute("title", "Joey");
  const work = page.getByRole("heading", { name: "Tasks", exact: true });
  await expect(work).toBeVisible();
  await page.getByRole("button", { name: "New Options", exact: true }).click();
  await page.getByRole("button", { name: "New Task" }).click();
  const editor = page.getByRole("dialog", { name: "Create A Task" });
  await editor.getByRole("button", { name: "Create Task", exact: true }).click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await editor.getByRole("textbox", { name: "Title", exact: true }).fill(taskTitle);
  await editor.getByLabel("Description").fill("Read the agreement and return the proposed amendments.");
  await editor.getByRole("combobox", { name: "Project", exact: true }).selectOption({ label: "Data Operations" });
  await editor.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await editor.getByLabel("Estimated Hours").fill("3");
  await editor.getByRole("button", { name: "Create Task", exact: true }).click();
  await expect(editor).toHaveCount(0);

  await page.getByRole("textbox", { name: "Search tasks" }).fill(taskTitle);
  await page.getByRole("button",{name:"Filter",exact:true}).click();
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("Low");
  await expect(page.getByText("No matching tasks")).toBeVisible();
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Kanban", exact: true }).click();
  let detail = await showTask(page);
  await detail.getByRole("button", { name: "More Item Options" }).click();
  await detail.getByRole("button", { name: "Submissions", exact: true }).click();
  await detail.getByLabel("Submission Note").fill("Reviewed all terms and highlighted two amendments.");
  await detail.getByRole("region", { name: "Submissions" }).getByLabel("Attach files", { exact: true }).setInputFiles({
    name: "supplier-review.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nSupplier review"),
  });
  await detail.getByRole("button", { name: "Submit Work", exact: true }).click();
  await expect(detail.getByText("supplier-review.pdf", { exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
  await detail.getByRole("button", { name: "Close updates" }).click();
  await expect(page.getByLabel("Status of " + taskTitle, { exact: true })).toHaveValue("In Review");

  await selectDemoRole(page, "Manager");
  detail = await showTask(page);
  await detail.getByRole("button", { name: "More Item Options" }).click();
  await detail.getByRole("button", { name: "Review Work", exact: true }).click();
  await expect(detail.getByRole("button", { name: "Request Changes" })).toBeDisabled();
  await detail.getByRole("textbox", { name: "Feedback", exact: true }).fill("All requested amendments are included.");
  await detail.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(detail.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await detail.getByRole("button", { name: "Close Submissions", exact: true }).click();
  await expect(detail.getByText("All requested amendments are included.", { exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "Close updates" }).click();
  await expect(page).toHaveURL(/#castle\/work$/);
  const status = page.getByLabel("Status for " + taskTitle, { exact: true });
  await expect(status).toHaveValue("Done");
  await page.reload();
  await expect(status).toHaveValue("Done");
  detail = await showTask(page);
  await detail.getByRole("button", { name: "More Item Options" }).click();
  await detail.getByRole("button", { name: "Reopen Task", exact: true }).click();
  await detail.getByRole("button", { name: "Close updates" }).click();
  await expect(status).toHaveValue("To Do");
});

test("profiles track work from assignment through approval", async ({page}) => {
  await page.goto("/");
  const cards = page.locator(".roster-card");
  await expect(cards).toHaveCount(7);
  await expect(cards.filter({hasText:"Dennis"})).toContainText("Cleaning Coordination Task");
  await cards.filter({hasText:"Joey"}).click();
  const profile = page.getByRole("dialog",{name:"Joey"});
  await profile.getByRole("button",{name:/Statement Task/}).click();
  const task = page.getByRole("dialog",{name:"Statement Task"});
  const options = task.getByRole("button",{name:"More Item Options"});
  for (const name of ["Start Work","Mark Blocked","Resume Work","Submit For Review"]) {
    await options.click();
    await task.getByRole("button",{name,exact:true}).click();
  }
  await task.getByLabel("Submission Note").fill("Ready to review");
  await task.getByRole("button",{name:"Submit Work"}).click();
  await task.getByRole("button",{name:"Approve",exact:true}).click();
  await options.click();
  await expect(task.getByRole("button",{name:"Reopen Task"})).toBeVisible();
  await task.getByRole("button",{name:"Close updates"}).click();
  await expect(profile.getByText("No Open Tasks")).toBeVisible();
  await expect(profile.getByRole("button",{name:/Statement Task/})).toContainText("Completed");
  await page.reload();
  await expect(cards.filter({hasText:"Joey"})).toContainText("1 done");
  await cards.filter({hasText:"Echo"}).click();
  await page.getByRole("button",{name:"Assign Task"}).click();
  await expect(page.getByLabel("Assignee",{exact:true})).toHaveValue("e6");
  await expect(page.getByLabel("Project",{exact:true})).toHaveValue("p2");
});
