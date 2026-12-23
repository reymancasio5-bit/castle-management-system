import { expect,test } from "@playwright/test";
import { openSettings } from "./profile-menu";

test("old appearance links open Profile and ignore the former text size preference",async({page})=>{
  await page.addInitScript(()=>localStorage.setItem("castle-large-text","true"));
  await page.goto("/#castle/settings/appearance");
  await expect(page.getByRole("heading",{name:"Profile Details"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Profile",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("button",{name:"Appearance",exact:true})).toHaveCount(0);
  await expect(page.getByRole("radiogroup",{name:"Workspace theme"})).toHaveCount(0);
  await expect(page.getByRole("switch",{name:"Larger text"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Accessibility options"})).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveClass(/large-text/);
});

test("the Settings theme switch persists across reloads and updates both boards and the Column Center",async({page},info)=>{
  const errors:string[]=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto("/#castle/settings");
  const picker=page.getByRole("main").getByRole("group",{name:"Quick theme selection"});
  const light=picker.getByRole("button",{name:"Light",exact:true});
  const dark=picker.getByRole("button",{name:"Dark",exact:true});
  await expect(light).toHaveAttribute("aria-pressed","true");
  await dark.click();
  await expect(dark).toHaveAttribute("aria-pressed","true");
  await expect(page.locator("body")).toHaveCSS("background-color","rgb(24, 27, 52)");
  const darkBackground=await page.locator("body").evaluate(body=>getComputedStyle(body).backgroundColor);
  const tab=page.getByRole("button",{name:"Profile",exact:true});
  await expect.poll(()=>tab.evaluate(node=>getComputedStyle(node,"::before").backgroundColor)).toBe("rgb(48, 55, 85)");
  await page.screenshot({path:info.outputPath("dark.png")});
  await page.reload();
  await expect(dark).toHaveAttribute("aria-pressed","true");
  await light.press("Enter");
  await expect(light).toHaveAttribute("aria-pressed","true");
  await expect(page.locator("body")).toHaveCSS("background-color","rgb(243, 246, 250)");
  const lightBackground=await page.locator("body").evaluate(body=>getComputedStyle(body).backgroundColor);
  await page.screenshot({path:info.outputPath("light.png")});
  for(const name of ["Tasks","Projects"]){
    await page.locator(".sidebar").getByRole("button",{name,exact:true}).click();
    await expect(page.locator(".board-shell")).toHaveCSS("background-color",lightBackground);
    const row=page.locator(".bd-item-name").first();
    await expect(row).toBeVisible();
    if(name==="Tasks")await page.screenshot({path:info.outputPath("light-board.png")});
    await page.getByRole("button",{name:"Column Center",exact:true}).click();
    const center=page.getByRole("dialog",{name:"Column Center"});
    await expect(center).toHaveCSS("background-color","rgb(255, 255, 255)");
    if(name==="Tasks")await page.screenshot({path:info.outputPath("light-center.png")});
    await page.keyboard.press("Escape");
    await openSettings(page);
    await dark.click();
    await page.locator(".sidebar").getByRole("button",{name,exact:true}).click();
    await expect(page.locator(".board-shell")).toHaveCSS("background-color",darkBackground);
    await row.click();
    await expect(page.locator(".cw-dialog")).toHaveCSS("color-scheme","dark");
    await page.keyboard.press("Escape");
    await openSettings(page);
    await light.click();
  }
  expect(errors).toEqual([]);
});

test("mobile Settings theme selection syncs across tabs",async({page,context},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/#castle/dashboard");
  await page.getByRole("button",{name:"Open navigation"}).click();
  const nav=page.getByRole("dialog",{name:"Navigation"});
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("button",{name:"Accessibility options"})).toHaveCount(0);
  await expect(nav.getByRole("button",{name:"Settings",exact:true})).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(nav).toHaveCount(0);
  await openSettings(page);
  const picker=page.getByRole("main").getByRole("group",{name:"Quick theme selection"});
  const dark=picker.getByRole("button",{name:"Dark",exact:true});
  await dark.click();
  await expect(dark).toHaveAttribute("aria-pressed","true");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("mobile.png")});
  const other=await context.newPage();
  await other.goto("/#castle/dashboard");
  await expect(other.locator("html")).toHaveAttribute("data-theme","dark");
  await expect(other.locator(".roster-card")).toHaveCount(7);
  await other.screenshot({path:info.outputPath("overview.png")});
  await openSettings(other);
  await other.getByRole("main").getByRole("button",{name:"Light",exact:true}).click();
  await expect(picker.getByRole("button",{name:"Light",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.locator("html")).toHaveAttribute("data-theme","light");
});
