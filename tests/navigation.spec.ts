import { expect, test, type Locator, type Page } from "@playwright/test";
import { openProfileMenu, profileButton, selectDemoRole } from "./profile-menu";

async function expectTopRightMenu(page: Page, menu: Locator) {
  const trigger = profileButton(page);
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(menu).toBeInViewport({ ratio: .99 });
  const avatar = await trigger.boundingBox();
  const panel = await menu.boundingBox();
  const viewport = page.viewportSize();
  if (!avatar || !panel || !viewport) throw new Error("Could not measure the profile menu");
  expect(avatar.y).toBeLessThan(50);
  expect(viewport.width - avatar.x - avatar.width).toBeLessThan(55);
  expect(panel.y).toBeGreaterThanOrEqual(avatar.y + avatar.height - 4);
  expect(Math.abs(panel.x + panel.width - avatar.x - avatar.width)).toBeLessThan(40);
}

test("the top-right avatar opens the signed-in profile and links to editing", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#castle/dashboard");
  const avatar = profileButton(page);
  await expect(avatar).toContainText("AL");
  await expect(avatar).toHaveAttribute("aria-expanded", "false");
  const sidebar = page.locator(".castle-sidebar");
  await expect(sidebar).not.toContainText("Arfey Li");
  await expect(sidebar.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "User Access", exact: true })).toHaveCount(0);
  const menu = await openProfileMenu(page);
  await expectTopRightMenu(page, menu);
  await expect(menu.locator(".profile-heading")).toContainText("Arfey Li");
  await expect(menu.getByRole("combobox", { name: "Demo Role" })).toHaveValue("Administrator");
  await expect(menu.getByRole("button", { name: "User Access" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Sign Out" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("profile-light.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(avatar).toBeFocused();
  await avatar.press("Enter");
  await expect(menu).toBeVisible();
  await page.getByRole("heading", { name: "Organization Overview" }).click({ position: { x: 8, y: 10 } });
  await expect(menu).toBeHidden();
  await expect(avatar).toHaveAttribute("aria-expanded", "false");
  await avatar.click();
  await menu.getByRole("button", { name: "My Profile", exact: true }).click();
  await expect(menu).toBeHidden();
  const profile = page.getByRole("dialog", { name: "Arfey Li" });
  await profile.getByRole("button", { name: "Edit Profile" }).click();
  await expect(profile).toBeHidden();
  await expect(page.getByLabel("Display Name", { exact: true })).toHaveValue("Arfey Li");
});

test("the board profile menu follows the current theme and opens notification settings", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#castle/work");
  await expect(page.locator(".bd-item-name").first()).toBeVisible();
  const menu = await openProfileMenu(page);
  const picker = menu.getByRole("group", { name: "Quick theme selection" });
  const surface = () => menu.evaluate(node => getComputedStyle(node).backgroundColor);
  const light = await surface();
  await picker.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(surface).not.toBe(light);
  await expectTopRightMenu(page, menu);
  await page.screenshot({ path: info.outputPath("profile-dark-board.png"), animations: "disabled" });
  await menu.getByRole("button", { name: "Notifications", exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/#castle\/settings\/notifications$/);
  await expect(page.getByRole("heading", { name: "Notification Preferences" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("an old portfolio bookmark opens the Castle overview", async ({ page }) => {
  await page.goto("/#portfolio/projects");
  await expect(page).toHaveURL(/#castle\/dashboard$/);
  await expect(page.getByRole("heading", {name:"Organization Overview"})).toBeVisible();
  await expect(page.getByRole("button", {name:"Overview", exact:true})).toHaveAttribute("aria-current", "page");
  await expect(page.getByText(/BrewedOps portfolio/i)).toHaveCount(0);
});

for (const theme of ["Light","Dark"]) {
  test(`Tasks and Projects retain the Overview sidebar in ${theme} mode`, async ({page})=>{
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.goto("/#castle/settings");
    const sidebar=page.locator(".castle-sidebar");
    const picker=page.getByRole("main").getByRole("group",{name:"Quick theme selection"});
    await picker.getByRole("button",{name:theme,exact:true}).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme.toLowerCase());
    await sidebar.getByRole("button",{name:"Overview",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Organization Overview"})).toBeVisible();
    await expect(sidebar.getByRole("button",{name:/^(Light|Dark|Sign out|Settings)$/})).toHaveCount(0);
    await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
    const layout=()=>sidebar.evaluate(panel=>({
      width:panel.clientWidth, background:getComputedStyle(panel).backgroundColor,
      parts:Array.from(panel.querySelectorAll(".castle-logo,nav button,.copyright"),part=>{
        const {x,y,width,height}=part.getBoundingClientRect();
        return {x,y,width,height,font:getComputedStyle(part).fontSize,icon:part.querySelector("svg")?.getAttribute("class")};
      }),
    }));
    const overview=await layout();
    for(const name of ["Tasks","Projects"]){
      const button=sidebar.getByRole("button",{name,exact:true});
      await button.click();
      await expect(button).toHaveAttribute("aria-current","page");
      await expect(sidebar.locator(".castle-logo")).toBeVisible();
      expect(await layout()).toEqual(overview);
    }
  });
}

test("resizing navigation keeps the workspace aligned across pages and reloads",async({page})=>{
  await page.setViewportSize({width:1900,height:875});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/#castle/dashboard");
  const handle=page.getByRole("separator",{name:"Resize navigation"});
  const sidebar=page.locator(".castle-sidebar");
  const checkWidth=async (width:number)=>{
    await expect(handle).toHaveAttribute("aria-valuenow",String(width));
    await expect(sidebar).toHaveCSS("width",width+"px");
    await expect.poll(()=>page.locator(".main-content").evaluate(main=>main.getBoundingClientRect().left)).toBe(width);
  };
  await checkWidth(280);
  expect(await sidebar.evaluate(panel=>panel.scrollHeight<=panel.clientHeight)).toBe(true);
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(150,430,{steps:5});
  await page.mouse.up();
  await checkWidth(220);
  await sidebar.getByRole("button",{name:"Projects",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Projects",exact:true})).toBeVisible();
  await checkWidth(220);
  await page.reload();
  await checkWidth(220);
  await handle.press("ArrowRight");
  await checkWidth(230);
  await handle.press("End");
  await checkWidth(360);
  await handle.dblclick();
  await checkWidth(280);
  await page.reload();
  await checkWidth(280);
});

test("Board defaults to the icon rail and remembers an explicit navigation choice", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#castle/dashboard");
  const sidebar = page.locator(".castle-sidebar");
  const navButton = (name: string) => sidebar.getByRole("button", { name, exact: true });
  const handle = page.getByRole("separator", { name: "Resize navigation" });
  await handle.press("Home");
  await expect(sidebar).toHaveCSS("width", "220px");
  await navButton("Board").click();
  await expect(navButton("Board")).toHaveAttribute("aria-current", "page");
  await expect(sidebar).toHaveCSS("width", "68px");
  await expect(handle).toBeHidden();
  await expect(navButton("Expand navigation")).toHaveAttribute("aria-expanded", "false");
  await expect(navButton("User Access")).toHaveCount(0);
  for (const section of [".main-content", ".workspace-header"]) {
    await expect.poll(() => page.locator(section).evaluate(node => node.getBoundingClientRect().left)).toBe(68);
  }
  await navButton("Projects").hover();
  await expect(navButton("Projects").locator(".nav-label")).toBeInViewport();
  await navButton("Projects").click();
  await expect(sidebar).toHaveCSS("width", "220px");
  await navButton("Board").click();
  await navButton("Expand navigation").press("Enter");
  await expect(navButton("Collapse navigation")).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(navButton("Board")).toHaveAttribute("aria-current", "page");
  await expect(sidebar).toHaveCSS("width", "220px");
  await navButton("Collapse navigation").click();
  await navButton("Tasks").click();
  await expect(navButton("Tasks")).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(sidebar).toHaveCSS("width", "68px");
  await expect(navButton("Tasks")).toHaveAttribute("aria-current", "page");
  await navButton("Expand navigation").click();
  await expect(handle).toHaveAttribute("aria-valuenow", "220");
});

test("the mobile drawer keeps navigation labels when desktop navigation is collapsed", async ({ page }) => {
  await page.goto("/#castle/dashboard");
  await page.getByRole("button", { name: "Collapse navigation" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  await expect(drawer.getByRole("button", { name: "Expand navigation" })).toHaveCount(0);
  await expect(drawer.getByText("Board", { exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "Board", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/#castle\/board(?:\/|$)/);
  await expect(page.locator(".main-content")).toHaveCSS("margin-left", "0px");
});

test("mobile navigation opens Projects and the profile menu opens Settings",async({ page },info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"Organization Overview"})).toBeVisible();
  await expect(page.getByRole("separator",{name:"Resize navigation"})).toBeHidden();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole("button",{name:"Open navigation"}).click();
  await page.getByRole("dialog").getByRole("button",{name:"Projects",exact:true}).click();
  await expect(page).toHaveURL(/#castle\/projects$/);
  await expect(page.getByRole("heading",{name:"Projects",exact:true})).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button",{name:"Open navigation"}).click();
  const drawer=page.getByRole("dialog",{name:"Navigation"});
  await expect(drawer.locator(".castle-logo")).toBeVisible();
  await expect(drawer.getByRole("button",{name:/^(Light|Dark|Sign out|Settings|User Access)$/})).toHaveCount(0);
  await expect(drawer).not.toContainText("Arfey Li");
  await expect(drawer.getByRole("button",{name:"Projects",exact:true})).toHaveAttribute("aria-current","page");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  const menu=await openProfileMenu(page);
  await expectTopRightMenu(page,menu);
  await expect(menu.getByRole("button",{name:"User Access",exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("profile-mobile.png"),animations:"disabled"});
  await menu.getByRole("button",{name:"Settings",exact:true}).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/#castle\/settings$/);
  await expect(page.getByRole("heading",{name:"Workspace Settings"})).toBeVisible();
});

test("a restricted employee opens their overview for management URLs",async({page})=>{
  await page.goto("/#castle/team");
  await selectDemoRole(page,"Employee");
  await expect(page.getByRole("heading",{name:"Organization Overview"})).toBeVisible();
  await expect(page.getByRole("button",{name:"User Access",exact:true})).toHaveCount(0);
  const menu=await openProfileMenu(page);
  await expect(menu.locator(".profile-heading")).toContainText("Joey");
  await expect(menu.getByRole("button",{name:/^(Team|User Access|Organization)$/})).toHaveCount(0);
  await expect(menu.getByRole("button",{name:"Settings",exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/#castle/reports");
  await expect(page).toHaveURL(/#castle\/dashboard$/);
  await expect(page.getByRole("heading",{name:"Organization Overview"})).toBeVisible();
});
