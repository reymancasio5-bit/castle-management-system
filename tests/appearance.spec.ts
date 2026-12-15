import { expect,test } from "@playwright/test";

test("appearance settings and the quick picker update both boards and the Column Center",async({page},info)=>{
  const errors:string[]=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto("/#castle/settings");
  await page.getByRole("button",{name:"Appearance",exact:true}).click();
  const light=page.getByRole("radio",{name:"Light"});
  const dark=page.getByRole("radio",{name:"Dark"});
  await expect(light).toBeChecked();
  await expect(page).toHaveURL(/settings\/appearance$/);
  await dark.check();
  await expect(dark).toBeChecked();
  await expect(page.locator("body")).toHaveCSS("background-color","rgb(24, 27, 52)");
  await expect(page.locator(".sidebar").getByRole("button",{name:"Dark"})).toHaveAttribute("aria-pressed","true");
  const tab=page.getByRole("button",{name:"Appearance",exact:true});
  await expect.poll(()=>tab.evaluate(node=>getComputedStyle(node,"::before").backgroundColor)).toBe("rgb(48, 55, 85)");
  await page.screenshot({path:info.outputPath("dark.png")});
  await page.reload();
  await expect(dark).toBeChecked();
  await dark.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(light).toBeChecked();
  await expect(page.locator("body")).toHaveCSS("background-color","rgb(244, 243, 236)");
  await page.screenshot({path:info.outputPath("light.png")});
  for(const name of ["Tasks","Projects"]){
    await page.locator(".sidebar").getByRole("button",{name,exact:true}).click();
    await expect(page.locator(".board-shell")).toHaveCSS("background-color","rgb(255, 255, 255)");
    const row=page.locator(".bd-item-name").first();
    await expect(row).toBeVisible();
    if(name==="Tasks")await page.screenshot({path:info.outputPath("light-board.png")});
    await page.getByRole("button",{name:"Column Center",exact:true}).click();
    const center=page.getByRole("dialog",{name:"Column Center"});
    await expect(center).toHaveCSS("background-color","rgb(255, 255, 255)");
    if(name==="Tasks")await page.screenshot({path:info.outputPath("light-center.png")});
    await page.keyboard.press("Escape");
    await page.locator(".sidebar").getByRole("button",{name:"Dark",exact:true}).click();
    await expect(page.locator(".board-shell")).toHaveCSS("background-color","rgb(24, 27, 52)");
    await row.click();
    await expect(page.locator(".cw-dialog")).toHaveCSS("color-scheme","dark");
    await page.keyboard.press("Escape");
    await page.locator(".sidebar").getByRole("button",{name:"Light",exact:true}).click();
  }
  expect(errors).toEqual([]);
});

test("mobile theme selection syncs to other tabs and does not change text size",async({page,context},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/#castle/settings/appearance");
  await page.getByRole("switch",{name:"Larger text"}).click();
  await expect(page.locator("html")).toHaveClass(/large-text/);
  await page.getByRole("button",{name:"Open navigation"}).click();
  const nav=page.getByRole("dialog",{name:"Navigation"});
  await nav.getByRole("button",{name:"Dark",exact:true}).click();
  await page.keyboard.press("Escape");
  await expect(nav).toHaveCount(0);
  await expect(page.getByRole("radio",{name:"Dark"})).toBeChecked();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("mobile.png")});
  const other=await context.newPage();
  await other.goto("/#castle/dashboard");
  await expect(other.locator("html")).toHaveAttribute("data-theme","dark");
  await expect(other.locator(".roster-card")).toHaveCount(7);
  await other.screenshot({path:info.outputPath("overview.png")});
  await other.locator(".sidebar").getByRole("button",{name:"Light",exact:true}).click();
  await expect(page.getByRole("radio",{name:"Light"})).toBeChecked();
  await expect(page.getByRole("switch",{name:"Larger text"})).toHaveAttribute("aria-checked","true");
});
