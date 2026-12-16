import { test, expect, type Page } from "@playwright/test";

const taskTitle = "Review the supplier agreement";

async function showTask(page: Page) {
  await page.getByRole("textbox", { name: "Search tasks" }).fill(taskTitle);
  await page.getByRole("button", { name: new RegExp("^" + taskTitle) }).click();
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
  await editor.getByRole("combobox", { name: "Project", exact: true }).selectOption({ label: "Data Operations" });
  await editor.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await editor.getByLabel("Estimated hours").fill("3");
  await editor.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(editor).toHaveCount(0);

  await page.getByRole("textbox", { name: "Search tasks" }).fill(taskTitle);
  await page.getByRole("button",{name:"Filter",exact:true}).click();
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("Low");
  await expect(page.getByText("No matching tasks")).toBeVisible();
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Kanban", exact: true }).click();
  let detail = await showTask(page);
  await detail.getByRole("button", { name: "More item options" }).click();
  await detail.getByRole("button", { name: "Submissions", exact: true }).click();
  await detail.getByLabel("Submission note").fill("Reviewed all terms and highlighted two amendments.");
  await detail.getByLabel("Demo attachment name").fill("supplier-review.pdf");
  await detail.getByRole("button", { name: "Submit work", exact: true }).click();
  await expect(detail.getByText("supplier-review.pdf", { exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await detail.getByRole("button", { name: "Close updates" }).click();
  await expect(page.getByLabel("Status of " + taskTitle, { exact: true })).toHaveValue("In Review");

  await page.getByRole("combobox", { name: "Demo role", exact: true }).selectOption({ label: "Manager" });
  detail = await showTask(page);
  await detail.getByRole("button", { name: "More item options" }).click();
  await detail.getByRole("button", { name: "Review work", exact: true }).click();
  await expect(detail.getByRole("button", { name: "Request changes" })).toBeDisabled();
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
  await detail.getByRole("button", { name: "More item options" }).click();
  await detail.getByRole("button", { name: "Reopen task", exact: true }).click();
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
  const options = task.getByRole("button",{name:"More item options"});
  for (const name of ["Start work","Mark blocked","Resume work","Submit for review"]) {
    await options.click();
    await task.getByRole("button",{name,exact:true}).click();
  }
  await task.getByLabel("Submission note").fill("Ready to review");
  await task.getByRole("button",{name:"Submit work"}).click();
  await task.getByRole("button",{name:"Approve",exact:true}).click();
  await options.click();
  await expect(task.getByRole("button",{name:"Reopen task"})).toBeVisible();
  await task.getByRole("button",{name:"Close updates"}).click();
  await expect(profile.getByText("No open tasks")).toBeVisible();
  await expect(profile.getByRole("button",{name:/Statement Task/})).toContainText("Completed");
  await page.reload();
  await expect(cards.filter({hasText:"Joey"})).toContainText("1 done");
  await cards.filter({hasText:"Echo"}).click();
  await page.getByRole("button",{name:"Assign task"}).click();
  await expect(page.getByLabel("Assignee",{exact:true})).toHaveValue("e6");
  await expect(page.getByLabel("Project",{exact:true})).toHaveValue("p2");
});
