import { expect, test, type Page } from "@playwright/test";
import { openProfileMenu, selectDemoRole } from "./profile-menu";

const button = (page: Page, name: string) => page.locator(".castle-sidebar").getByRole("button",{name,exact:true});
async function editJoey(page: Page) {
  await page.getByRole("button",{name:"Page Access for Joey", exact:true}).click();
  const dialog = page.getByRole("dialog",{name:"Page Access"});
  const permission = (name:string) => dialog.getByRole("checkbox",{name, exact:true});
  const save = async () => {
    await dialog.getByRole("button",{name:"Save Changes"}).click();
    await expect(dialog).toBeHidden();
  };
  return {dialog,permission,save};
}

test("admin can grant full page actions, block navigation and deep links, and reset defaults", async ({page},info) => {
  await page.goto("/#castle/access");
  await expect(page.getByRole("button",{name:"Page access for Arfey Li"})).toHaveCount(0);
  const {dialog,permission,save} = await editJoey(page);
  await expect(dialog.getByRole("checkbox")).toHaveCount(10);
  await expect(permission("Discussions")).toHaveCount(0);
  for (const name of ["Overview", "Tasks", "Projects", "Board", "SOP"]) {
    await expect(permission(name)).toBeChecked();
    await expect(permission(name)).toHaveAccessibleDescription(/Full Access.*Default/);
  }
  await expect(dialog.locator("input:indeterminate")).toHaveCount(0);
  await expect(permission("Team")).not.toBeChecked();
  await expect(permission("Reports")).not.toBeChecked();
  await expect(permission("Onboarding Team")).not.toBeChecked();
  await expect(dialog).toContainText("authenticated PostgreSQL");
  await permission("Onboarding Team").check();
  await permission("Projects").uncheck();
  await permission("Assistant").uncheck();
  await permission("Reports").check();
  await dialog.screenshot({path:info.outputPath("permissions.png"),animations:"disabled"});
  await save();
  await page.reload();
  await editJoey(page);
  await expect(permission("Tasks")).toBeChecked();
  await expect(permission("SOP")).toBeChecked();
  await expect(permission("Projects")).not.toBeChecked();
  await expect(permission("Onboarding Team")).toBeChecked();
  await dialog.getByRole("button",{name:"Cancel"}).click();
  await selectDemoRole(page,"Employee");
  await expect(page.getByRole("heading",{name:"Organization Overview"})).toBeVisible();
  for (const name of ["User Access","Messages","Team","Projects","Discussions"]) await expect(button(page,name)).toHaveCount(0);
  await expect(page.getByRole("button",{name:"AI Assistant",exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Invite A User"})).toHaveCount(0);
  await expect(button(page,"Reports")).toBeVisible();
  await button(page,"SOP").click();
  await expect(page.getByRole("button",{name:"Upload SOP"})).toBeVisible();
  await button(page,"Onboarding Team").click();
  await expect(page.getByRole("heading",{name:"Onboarding Team",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"New Listing"})).toBeVisible();
  await button(page,"Tasks").click();
  await expect(page.getByRole("button",{name:"Automate",exact:true})).toBeVisible();
  await expect(page.locator('tr[data-row="t1"]')).toBeVisible();
  for (const link of ["projects/updates/p1","discussions/p1?update=old","discussions"]) {
    await page.goto("/#castle/"+link);
    await expect(page).toHaveURL(/#castle\/dashboard$/);
    await expect(page.getByRole("heading",{name:"Organization Overview"})).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await selectDemoRole(page,"Administrator");
  const menu = await openProfileMenu(page);
  await menu.getByRole("button",{name:"User Access",exact:true}).click();
  await editJoey(page);
  await dialog.getByRole("button",{name:"Reset To Defaults"}).click();
  await save();
  await page.getByRole("link",{name:"Access History"}).click();
  await expect(page.getByRole("region",{name:"Access changes"})).toContainText("Page access changed");
  await selectDemoRole(page,"Employee");
  await expect(button(page,"Tasks")).toBeVisible();
  await expect(button(page,"Reports")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"AI Assistant",exact:true})).toBeVisible();
  await expect(button(page,"Projects")).toBeVisible();
  await expect(button(page,"Onboarding Team")).toHaveCount(0);
  await page.goto("/#castle/discussions/p1");
  await expect(page).toHaveURL(/#castle\/projects\/updates\/p1$/);
  await expect(page.getByRole("dialog",{name:"Data Operations"})).toBeVisible();
  await page.goto("/#castle/onboarding/sample-0");
  await expect(page.getByRole("heading",{name:"Organization Overview"})).toBeVisible();
  await expect(page.getByText("Willow House")).toHaveCount(0);
});

test("a member with no workspace pages can still use personal settings and sign out", async ({page},info) => {
  await page.addInitScript(() => localStorage.setItem("castle-dark","true"));
  await page.setViewportSize({width:390,height:844});
  await page.goto("/#castle/access");
  const {dialog,save} = await editJoey(page);
  await expect(dialog).toBeVisible();
  await page.screenshot({path:info.outputPath("permissions-phone.png"),animations:"disabled"});
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  for (const box of await dialog.getByRole("checkbox").all()) await box.uncheck();
  await expect(dialog).toContainText("0 of 10 pages allowed");
  await save();
  await selectDemoRole(page,"Employee");
  await expect(page.getByRole("heading",{name:"Workspace Settings"})).toBeVisible();
  await page.goto("/#castle/board");
  await expect(page.getByRole("heading",{name:"Workspace Settings"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Import",exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Open profile menu"})).toBeVisible();
});
