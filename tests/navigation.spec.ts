import { expect, test } from "@playwright/test";

test("an old portfolio bookmark opens the Castle overview", async ({ page }) => {
  await page.goto("/#portfolio/projects");
  await expect(page).toHaveURL(/#castle\/dashboard$/);
  await expect(page.getByRole("heading", {name:"Organization overview"})).toBeVisible();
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
    await expect(page.getByRole("heading",{name:"Organization overview"})).toBeVisible();
    await expect(sidebar.getByRole("button",{name:/^(Light|Dark|Sign out)$/})).toHaveCount(0);
    await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
    const layout=()=>sidebar.evaluate(panel=>({
      width:panel.clientWidth, background:getComputedStyle(panel).backgroundColor,
      parts:Array.from(panel.querySelectorAll(".castle-logo,.profile-heading,.role-switch,nav button,.copyright"),part=>{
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

test("the mobile workspace drawer opens Projects from Overview",async({ page })=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"Organization overview"})).toBeVisible();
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
  await expect(drawer.getByRole("button",{name:/^(Light|Dark|Sign out)$/})).toHaveCount(0);
  await expect(drawer.locator(".profile-heading")).toContainText("Arfey Li");
  await expect(drawer.getByRole("button",{name:"Projects",exact:true})).toHaveAttribute("aria-current","page");
});

test("a restricted employee opens their overview for management URLs",async({page})=>{
  await page.goto("/#castle/team");
  await page.getByRole("combobox",{name:"Demo role",exact:true}).selectOption("Employee");
  await expect(page.locator(".profile-heading")).toContainText("Joey");
  await expect(page.getByRole("heading",{name:"My overview"})).toBeVisible();
  await expect(page.getByRole("button",{name:"User access",exact:true})).toHaveCount(0);
  await page.goto("/#castle/reports");
  await expect(page.getByRole("heading",{name:"My overview"})).toBeVisible();
});
