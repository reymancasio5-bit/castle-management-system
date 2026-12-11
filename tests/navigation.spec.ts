import { expect, test } from "@playwright/test";

test("an old portfolio bookmark opens the Castle overview", async ({ page }) => {
  await page.goto("/#portfolio/projects");
  await expect(page).toHaveURL(/#castle\/dashboard$/);
  await expect(page.getByRole("heading", {name:"Organization overview"})).toBeVisible();
  await expect(page.getByRole("button", {name:"Overview", exact:true})).toHaveAttribute("aria-current", "page");
  await expect(page.getByText(/BrewedOps portfolio/i)).toHaveCount(0);
});

test("the mobile workspace drawer opens Projects from Overview",async({ page })=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"Organization overview"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole("button",{name:"Open navigation"}).click();
  await page.getByRole("dialog").getByRole("button",{name:"Projects",exact:true}).click();
  await expect(page).toHaveURL(/#castle\/projects$/);
  await expect(page.getByRole("heading",{name:"Projects",exact:true})).toBeVisible();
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
