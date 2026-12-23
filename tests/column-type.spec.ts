import { expect, test, type Locator, type Page } from "@playwright/test";

async function openPicker(page: Page, column: string) {
  await page.getByRole("button", { name: column + " column menu", exact: true }).first().click();
  await page.getByRole("button", { name: "Change Column Type", exact: true }).click();
  return page.getByRole("dialog", { name: "Change Column Type" });
}

async function choose(picker: Locator, type: string) {
  await picker.getByRole("searchbox", { name: "Search column types" }).fill(type);
  await picker.getByRole("radio", { name: type, exact: true }).check();
  await picker.getByRole("button", { name: "Change Type", exact: true }).click();
  await expect(picker).toHaveCount(0);
}

test("sorting and freezing follow the column while Calendar edits the underlying deadline", async ({page}) => {
  await page.goto("/#castle/work");
  const menu = page.getByRole("button",{name:"Due date column menu",exact:true}).first();
  await menu.click();
  await page.getByRole("button",{name:"Sort Descending", exact:true}).click();
  const first = page.locator("tr[data-row]").first();
  await expect(first).toHaveAttribute("data-row","t3");
  await menu.click();
  await page.getByRole("button",{name:"Freeze column", exact:true}).click();
  await choose(await openPicker(page, "Due date"), "Text");
  await expect(first).toHaveAttribute("data-row","t3");
  await menu.click();
  await expect(page.getByRole("button",{name:"Unfreeze column", exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Calendar",exact:true}).click();
  await page.getByRole("button",{name:"Agenda",exact:true}).click();
  const date = page.getByLabel("Date of Statement Task");
  const original = await date.inputValue();
  const next = original.slice(0,8) + (original.endsWith("01") ? "02" : "01");
  await date.fill(next);
  await date.press("Enter");
  await expect(date).toHaveValue(next);
  await page.getByRole("button",{name:"Main Table",exact:true}).click();
  await choose(await openPicker(page,"Due date"),"Date");
  await expect(page.getByLabel("Due date for Statement Task")).toHaveValue(next);
});

test("Due date menu shows icons and swaps the column type without changing the task deadline", async ({page}, info) => {
  await page.goto("/#castle/work");
  const row = page.locator('tr[data-row="t1"]');
  const deadline = row.getByLabel("Due date for Statement Task");
  const original = await deadline.inputValue();
  await page.getByRole("button", {name:"Due date column menu", exact:true}).first().click();
  const menu = page.getByRole("region", {name:"Due date column menu options"});
  await expect(menu.getByRole("button", {name:"Edit Column", exact:true})).toBeVisible();
  await expect(menu.locator("button:not(:has(svg[data-icon]))")).toHaveCount(0);
  await page.screenshot({path:info.outputPath("column-menu.png"), animations:"disabled"});
  await menu.getByRole("button", {name:"Change Column Type", exact:true}).click();
  const picker = page.getByRole("dialog", {name:"Change Column Type"});
  await expect(picker.getByRole("button", {name:"Change Type", exact:true})).toBeDisabled();
  await expect(picker.locator('svg[data-icon="calendar"]').first()).toBeVisible();
  await expect(picker.locator('svg[data-icon="font"]').first()).toBeVisible();
  await picker.screenshot({path:info.outputPath("column-picker.png"), animations:"disabled"});
  await choose(picker, "Text");
  const text = row.getByRole("textbox", {name:"Due date", exact:true});
  await expect(text).toHaveValue(original);
  await text.fill("After checkout");
  await text.press("Enter");
  await expect(text).toHaveAttribute("value", "After checkout");
  await page.reload();
  await expect(text).toHaveValue("After checkout");
  await choose(await openPicker(page, "Due date"), "Date");
  await expect(deadline).toHaveValue(original);
  await page.reload();
  await choose(await openPicker(page, "Due date"), "Text");
  await expect(text).toHaveValue("After checkout");
});

test("a Projects custom column supports cancelling and changing type in dark mode", async ({page}, info) => {
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  await page.goto("/#castle/projects");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", {name:"Column Center", exact:true}).click();
  const center = page.getByRole("dialog", {name:"Column Center"});
  const card = center.getByRole("article").filter({has:page.getByRole("heading", {name:"Text", exact:true})});
  await card.getByRole("button", {name:"Add To Board"}).click();
  const row = page.locator('tr[data-row="p1"]');
  const value = row.getByRole("textbox", {name:"Text", exact:true});
  await value.fill("42");
  await value.press("Enter");
  await expect(value).toHaveAttribute("value", "42");
  const picker = await openPicker(page, "Text");
  await picker.getByRole("radio", {name:"Numbers", exact:true}).check();
  await picker.getByRole("button", {name:"Cancel"}).click();
  await expect(value).toHaveValue("42");
  await page.setViewportSize({width:390, height:800});
  const smallPicker = await openPicker(page, "Text");
  await expect(smallPicker).toBeVisible();
  expect(await smallPicker.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await smallPicker.screenshot({path:info.outputPath("dark-mobile-picker.png"), animations:"disabled"});
  await choose(smallPicker, "Numbers");
  await page.reload();
  await expect(row.getByRole("spinbutton", {name:"Text", exact:true})).toHaveValue("42");
});
