import { expect, test } from "@playwright/test";

test("the reference gallery opens build notes, projects, and Castle", async ({ page }) => {
  await page.goto("/#portfolio/projects");
  await expect(page.getByRole("heading", {name:"Real apps, funnels and GHL builds you can open."})).toBeVisible();
  await expect(page.locator(".feature-card")).toHaveCount(5);
  await page.getByRole("button",{name:/Support Ticket System/}).click();
  await expect(page.getByRole("dialog")).toContainText("Routing");
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Open Automations",exact:true}).click();
  await expect(page.getByRole("dialog",{name:"Automations"})).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:/Castle workspace/}).click();
  await expect(page).toHaveURL(/#castle\/dashboard$/);
  await expect(page.getByRole("combobox",{name:"Demo role",exact:true})).toBeVisible();
});

test("a mobile visitor can reach the workspace from the navigation drawer",async({ page })=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/#portfolio/projects");
  await expect(page.getByRole("heading",{name:/Real apps/})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole("button",{name:"Open navigation"}).click();
  await page.getByRole("dialog").getByRole("button",{name:/Castle workspace/}).click();
  await expect(page).toHaveURL(/#castle\/dashboard$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a restricted employee opens their overview for management URLs",async({page})=>{
  await page.goto("/#castle/team");
  await page.getByRole("combobox",{name:"Demo role",exact:true}).selectOption("Employee");
  await expect(page.locator(".profile-heading")).toContainText("Sarah");
  await expect(page.getByRole("heading",{name:"My overview"})).toBeVisible();
  await expect(page.getByRole("button",{name:"User access",exact:true})).toHaveCount(0);
  await page.goto("/#castle/reports");
  await expect(page.getByRole("heading",{name:"My overview"})).toBeVisible();
});
