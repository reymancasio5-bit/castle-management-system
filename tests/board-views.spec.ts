import { test, expect, type Page } from "@playwright/test";
import { selectDemoRole } from "./profile-menu";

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

test("board import validates beyond the preview and leaves Tasks and Projects unchanged", async ({page}) => {
  const readWork = async (screen: "work" | "projects") => {
    await page.goto("/#castle/" + screen);
    await expect(page.getByRole("heading",{name:screen === "work" ? "Tasks" : "Projects",level:1})).toBeVisible();
    const names = page.locator(".bd-item-name");
    await expect(names.first()).toBeVisible();
    await page.getByRole("button",{name:"Board Menu"}).click();
    await expect(page.getByRole("button",{name:/^Import\b/})).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".bd-tabs")).not.toContainText("Intake");
    return names.allTextContents();
  };
  const tasks = await readWork("work");
  const projects = await readWork("projects");
  await page.goto("/#castle/board");
  const dialog = page.getByRole("dialog",{name:"Import CSV Or Excel"});
  const upload = async () => {
    await page.getByRole("button",{name:"Import",exact:true}).click();
    await dialog.getByLabel("Excel Or CSV File").setInputFiles({
      name: "assignments.csv", mimeType: "text/csv",
      buffer: Buffer.from([
        "Section,Title,Assignee,Project,Due date,Hours",
        'New,"Invoice, round 2",Joey,Data Operations,2027-04-12,2',
        ...[1,2,3,4].map(n => "New,Check linens " + n + ",,,2027-04-15,1"),
        "New,Inspection,External reviewer,,2027-04-20,TBD",
      ].join("\n")),
    });
    await dialog.getByLabel("Board Name").fill("Intake");
  };
  const confirm = dialog.getByRole("button",{name:"Import Board"});
  await upload();
  await dialog.getByRole("button",{name:"Cancel"}).click();
  await expect(page.getByRole("link",{name:"Intake",exact:true})).toHaveCount(0);
  await upload();
  await dialog.getByLabel("Map Hours").selectOption("new:numbers");
  await expect(dialog.getByRole("alert")).toContainText("Row 7");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Map Hours").selectOption("new:text");
  await expect(dialog.getByRole("table").getByText("Invoice, round 2")).toBeVisible();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  const group = page.getByRole("table",{name:"New",exact:true});
  await expect(group.getByLabel("Due date",{exact:true}).first()).toHaveValue("2027-04-12");
  await expect(group.getByLabel("Assignee",{exact:true}).last()).toHaveValue("External reviewer");
  await expect(group.getByLabel("Hours",{exact:true}).last()).toHaveValue("TBD");
  expect(await readWork("work")).toEqual(tasks);
  expect(await readWork("projects")).toEqual(projects);
  await selectDemoRole(page,"Employee");
  const menu = page.locator(".castle-sidebar");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveAttribute("title", "Joey");
  await expect(menu.getByRole("button",{name:"Tasks",exact:true})).toBeVisible();
  await menu.getByRole("button",{name:"Board",exact:true}).click();
  await page.getByRole("link",{name:"Intake",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Intake",level:1})).toBeVisible();
  await expect(group.getByLabel("Hours",{exact:true}).last()).toHaveValue("TBD");
});
