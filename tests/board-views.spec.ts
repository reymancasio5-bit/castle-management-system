import { test, expect, type Page } from "@playwright/test";

function view(page: Page, name: string) {
  return page.locator(".bd-tabs").getByRole("button", {name,exact:true}).click();
}

test("Kanban and calendar changes reach the dashboard, timeline and main table", async ({page}) => {
  await page.goto("/#castle/work");
  await view(page, "Kanban");
  const card = page.getByRole("article").filter({hasText:"Statement Task"});
  const active = page.getByRole("region", {name:"In Progress", exact:true});
  await card.dragTo(active);
  await expect(active.getByLabel("Status of Statement Task")).toHaveValue("In Progress");
  await view(page, "Calendar");
  const event = page.getByRole("button", {name:"Statement Task", exact:true});
  const target = page.locator("[data-date]").nth(14);
  await expect(event).toBeVisible();
  const next = await target.getByText("Statement Task").count() ? page.locator("[data-date]").nth(15) : target;
  const date = await next.getAttribute("data-date");
  expect(date).toBeTruthy();
  await event.dragTo(next);
  await expect(next.getByText("Statement Task")).toBeVisible();
  await page.getByRole("button",{name:"Agenda",exact:true}).click();
  await expect(page.getByLabel("Date of Statement Task")).toHaveValue(date!);
  await view(page, "Timeline");
  await expect(page.getByLabel("Date of Statement Task")).toHaveValue(date!);
  await view(page, "Dashboard");
  const dashboard = page.getByRole("region",{name:"Dashboard view"});
  await dashboard.getByRole("button",{name:/^In Progress/}).click();
  await expect(dashboard.getByRole("button",{name:/Statement Task/})).toBeVisible();
  await expect(dashboard.getByRole("button",{name:/Cleaning Coordination Task/})).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Due date for Statement Task")).toHaveValue(date!);
  await expect(page.getByLabel("Status for Statement Task")).toHaveValue("In Progress");
});

test("project status changes are editable in Kanban and project cards open from Dashboard", async ({page}) => {
  await page.goto("/#castle/projects");
  await view(page,"Kanban");
  await page.getByLabel("Status of Data Operations").selectOption("Done");
  await expect(page.getByRole("region",{name:"Done",exact:true}).getByText("Data Operations",{exact:true})).toBeVisible();
  await view(page,"Dashboard");
  await page.getByRole("button",{name:/Completed projects/}).click();
  await page.getByRole("button",{name:/Data Operations/}).click();
  await expect(page.getByRole("dialog",{name:"Data Operations"})).toBeVisible();
});

test("import validates every CSV row before preview and saves the mapped values only after confirmation", async ({page}) => {
  await page.goto("/#castle/work");
  await page.getByRole("button",{name:"Board menu"}).click();
  await page.getByRole("button",{name:"Import CSV"}).click();
  const dialog = page.getByRole("dialog",{name:"Import CSV"});
  const upload = (person: string) => dialog.getByLabel("CSV file").setInputFiles({
    name: "assignments.csv", mimeType: "text/csv",
    buffer: Buffer.from('Title,Assignee,Project,Due date,Hours\n"Invoice, round 2",Joey,Data Operations,2027-04-12,2\nCheck linens,' + person + ',Data Operations,2027-04-15,1'),
  });
  const confirm = dialog.getByRole("button",{name:"Import rows"});
  await upload("Unknown");
  await expect(dialog.getByRole("alert")).toContainText("Row 3");
  await expect(confirm).toBeDisabled();
  await upload("Dennis");
  await expect(dialog.getByText("Invoice, round 2")).toBeVisible();
  await expect(page.locator("tr[data-row]")).toHaveCount(3);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.locator("tr[data-row]")).toHaveCount(5);
  await expect(page.getByLabel("Due date for Invoice, round 2")).toHaveValue("2027-04-12");
  await expect(page.getByLabel("Assignee for Check linens")).toHaveValue("e5");
});
