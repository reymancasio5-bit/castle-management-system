import { expect, test } from "@playwright/test";
import { openProfileMenu, selectDemoRole } from "./profile-menu";

test("team assignment grants access without promoting employees and revocation blocks deep links", async ({ page }, info) => {
  await page.goto("/#castle/access");
  const crm = page.getByRole("navigation").getByRole("button", { name: "Onboarding Team" });
  const picker = page.getByLabel("Team for Joey", { exact:true });
  const save = page.getByRole("button", { name:"Save team for Joey" });
  await picker.selectOption("Listing Onboarding Team");
  await save.click();
  await expect(save).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText:"Team updated for Joey" })).toBeVisible();
  await page.screenshot({path:info.outputPath("teams.png"),animations:"disabled"});
  await selectDemoRole(page, "Employee");
  await expect(page.getByRole("heading", {name:"Organization Overview"})).toBeVisible();
  await crm.click();
  await expect(page.getByRole("button",{name:"Open Willow House"})).toBeVisible();
  await expect(page.getByRole("button",{name:"User Access",exact:true})).toHaveCount(0);
  await selectDemoRole(page, "Administrator");
  const menu = await openProfileMenu(page);
  await menu.getByRole("button",{name:"User Access",exact:true}).click();
  await picker.selectOption("Unassigned");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText:"Team updated for Joey" })).toBeVisible();
  await selectDemoRole(page, "Employee");
  await expect(crm).toHaveCount(0);
  await page.goto("/#castle/onboarding/sample-0");
  await expect(page.getByRole("heading", {name:"Organization Overview"})).toBeVisible();
  await expect(page.getByText("Willow House")).toHaveCount(0);
  await selectDemoRole(page, "Manager");
  await expect(page.getByRole("button", {name:"Open profile menu"})).toHaveAttribute("title", /Reyman/);
  await expect(page.getByRole("heading",{name:"Organization Overview"})).toBeVisible();
  await expect(crm).toHaveCount(0);
});

test("listing filters, drag movement and desktop layout", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion:"reduce" });
  await page.goto("/#castle/onboarding");
  const willow = page.getByRole("button", {name:"Open Willow House"});
  await expect(willow).toBeVisible();
  await page.screenshot({path:info.outputPath("listings.png"),animations:"disabled"});
  await page.getByRole("button", {name:/Follow-ups due/}).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await page.getByRole("button", {name:"Clear Filters"}).click();
  await expect(page.locator("tbody tr")).toHaveCount(7);
  await page.getByRole("button",{name:"Pipeline",exact:true}).click();
  const pipeline = page.getByRole("region", {name:"Listing pipeline"});
  await expect(pipeline.getByRole("heading")).toHaveCount(7);
  const lane = pipeline.locator("section").filter({has:page.getByRole("heading", {name:/^Intake/})});
  await expect(lane).toBeVisible();
  expect(await pipeline.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("pipeline.png"),animations:"disabled"});
  await willow.dragTo(lane);
  await expect(lane.getByRole("button", {name:"Open Willow House"})).toBeEnabled();
  await page.getByRole("button",{name:"Listings",exact:true}).click();
  await page.getByLabel("Filter by stage").selectOption("Intake");
  await expect(page.locator("tbody tr")).toHaveCount(3);
  for (const width of [1920,1366,1150,1024,768,600,420,360,320]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(willow).toBeVisible();
  }
});
