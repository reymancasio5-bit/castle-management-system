import {test,expect} from "@playwright/test";

test("a rule applies to an inline status change and groups, archive and restore retain the row",async({page},info)=>{
  await page.goto("/#castle/work");
  const row=page.locator('tr[data-row="t1"]');
  await expect(row).toBeVisible();
  await page.screenshot({path:info.outputPath("board.png")});
  await page.getByRole("button",{name:"Automate"}).click();
  await page.getByRole("button",{name:"Add automation"}).click();
  await page.getByRole("button",{name:"Save automations"}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await row.getByLabel("Status for Statement Task").selectOption("Blocked");
  await expect(row.getByLabel("Priority for Statement Task")).toHaveValue("High");
  await page.getByRole("button",{name:"Add new group"}).click();
  await page.getByLabel("Group name").fill("Finance");
  await page.getByRole("button",{name:"Add group",exact:true}).click();
  await row.getByLabel("Select Statement Task").check();
  await page.getByRole("button",{name:"Change",exact:true}).click();
  await page.getByLabel("Move to group").selectOption({label:"Finance"});
  await expect(page.getByRole("table",{name:"Finance tasks"})).toContainText("Statement Task");
  await row.getByRole("button",{name:"Actions for Statement Task"}).click();
  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Archive",exact:true}).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button",{name:"Board menu"}).click();
  await page.getByRole("button",{name:"Archived tasks"}).click();
  await page.getByRole("button",{name:"Restore"}).click();
  await expect(row).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("table",{name:"Finance tasks"})).toContainText("Statement Task");
});

test("a new project can be filtered in a saved view and opened",async({page})=>{
  await page.goto("/#castle/projects");
  await page.getByRole("button",{name:"New project",exact:true}).click();
  await page.getByLabel("Project name").fill("Coastal listings");
  await page.getByRole("button",{name:"Create project"}).click();
  await expect(page.locator(".bd-item-name")).toHaveCount(3);
  await page.getByLabel("Search projects").fill("Coastal");
  await page.getByRole("button",{name:"Add view",exact:true}).click();
  await page.getByLabel("View name").fill("Beach houses");
  await page.getByRole("button",{name:"Save",exact:true}).click();
  await page.reload();
  await page.getByRole("button",{name:"Beach houses"}).click();
  await expect(page.locator(".bd-item-name")).toHaveCount(1);
  await page.locator(".bd-item-name").click();
  await expect(page.getByRole("dialog",{name:"Coastal listings"})).toBeVisible();
});

test("the mobile table scrolls without widening the page and the column catalog opens",async({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/#castle/projects");
  await expect(page.locator(".bd-item-name").first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("mobile.png")});
  await page.getByRole("button",{name:"Column Center",exact:true}).click();
  await expect(page.getByRole("dialog",{name:"Column Center"})).toBeVisible();
  await page.setViewportSize({width:1440,height:900});
  await page.screenshot({path:info.outputPath("center.png")});
});

test("quick add opens an editable row with the group's status and a checklist",async({page})=>{
  await page.goto("/#castle/work");
  const table=page.getByRole("table",{name:"To Do tasks"});
  await table.getByRole("button",{name:"Add task",exact:false}).click();
  await table.getByLabel("New task name").fill("Check owner statement");
  await table.getByLabel("Quick assignee").selectOption({label:"Joey"});
  await table.getByLabel("New task name").press("Enter");
  const row=table.locator("tr[data-row]").filter({hasText:"Check owner statement"});
  await expect(row.getByLabel("Assignee for Check owner statement")).toHaveValue("e3");
  await row.getByLabel("Subitems for Check owner statement").click();
  await table.getByLabel("Add subitem").fill("Check balance");
  await table.getByLabel("Add subitem").press("Enter");
  const checkbox=table.getByLabel("Complete Check balance");
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(row.getByRole("progressbar")).toHaveAttribute("value","100");
});
