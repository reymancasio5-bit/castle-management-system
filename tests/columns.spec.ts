import { expect, test, type Page } from "@playwright/test";

async function addColumn(page: Page, name: string) {
  await page.getByRole("button", { name: "Column Center", exact: true }).click();
  const center = page.getByRole("dialog", {name: "Column Center"});
  await center.getByRole("searchbox", {name: "Search columns"}).fill(name);
  const card = center.getByRole("article").filter({
    has: page.getByRole("heading", {name, exact: true}),
  });
  await card.getByRole("button", {name: "Add to board"}).click();
  await expect(center).toHaveCount(0);
}

for (const [area, id] of [["work","t1"], ["projects","p1"]]) {
  test(area + " supports adding, editing and renaming columns without losing data", async ({page}) => {
    await page.goto("/#castle/" + area);
    const row = page.locator(".bd-group tr[data-row=" + id + "]");
    await addColumn(page, "Text");
    const text = row.getByRole("textbox", {name:"Text", exact:true});
    await text.fill("Riverside");
    await text.press("Enter");
    await expect(text).toHaveAttribute("value", "Riverside");
    await page.reload();
    await expect(text).toHaveValue("Riverside");
    await page.getByRole("button", {name:"Text column menu", exact:true}).first().click();
    await page.getByRole("button", {name:"Edit column", exact:true}).click();
    const settings = page.getByRole("dialog", {name:"Edit Text column"});
    await settings.getByLabel("Column name").fill("Property");
    await settings.getByRole("button", {name:"Save column"}).click();
    await expect(row.getByRole("textbox", {name:"Property", exact:true})).toHaveValue("Riverside");
    await page.goto("/#castle/" + (area === "work" ? "projects" : "work"));
    await expect(page.locator(".bd-group tr[data-row]").first()).toBeVisible();
    await expect(page.getByRole("button", {name:"Property column menu"})).toHaveCount(0);
  });
}

test("formula columns recalculate when a numeric source changes", async ({page}) => {
  await page.goto("/#castle/work");
  const row = page.locator(".bd-group tr[data-row=t1]");
  await addColumn(page, "Numbers");
  const amount = row.getByRole("spinbutton", {name:"Numbers"});
  await amount.fill("12.5");
  await amount.press("Enter");
  await addColumn(page, "Formula");
  const settings = page.getByRole("dialog", {name:"Edit Formula column"});
  await settings.getByLabel(/^Formula/).fill("ROUND({Numbers} * 2, 2)");
  await settings.getByRole("button", {name:"Save column"}).click();
  await expect(row.getByText("25", {exact:true})).toBeVisible();
  await amount.fill("10");
  await amount.press("Enter");
  await expect(row.getByText("20", {exact:true})).toBeVisible();
});

test("dropdowns keep multiple labels and timelines validate dates", async ({page}) => {
  await page.goto("/#castle/projects");
  const row = page.locator(".bd-group tr[data-row=p1]");
  await addColumn(page, "Dropdown");
  await row.getByRole("button", {name:"Dropdown"}).click();
  const dropdown = page.getByRole("dialog", {name:"Dropdown"});
  await dropdown.getByLabel("Airbnb").check();
  await dropdown.getByLabel("Vrbo").check();
  await dropdown.getByRole("button", {name:"Save", exact:true}).click();
  await addColumn(page, "Timeline");
  await row.getByRole("button", {name:"Timeline", exact:true}).click();
  const timeline = page.getByRole("dialog", {name:"Timeline"});
  await timeline.getByLabel("Start date").fill("2027-02-02");
  await timeline.getByLabel("End date").fill("2027-02-01");
  await timeline.getByRole("button", {name:"Save", exact:true}).click();
  await expect(timeline.getByRole("alert")).toContainText("end date");
  await timeline.getByLabel("End date").fill("2027-02-03");
  await timeline.getByRole("button", {name:"Save", exact:true}).click();
  await expect(row.getByRole("button", {name:"Timeline", exact:true})).toContainText("2027-02-03");
  await page.reload();
  await expect(row.getByText("Airbnb", {exact:true})).toBeVisible();
  await expect(row.getByText("Vrbo", {exact:true})).toBeVisible();
});

test("duplicating a column copies visible values while templates share only settings",async({page})=>{
  await page.goto("/#castle/work");
  await addColumn(page,"Text");
  const row=page.locator('tr[data-row="t1"]');
  const cell=row.getByRole("textbox",{name:"Text",exact:true});
  await cell.fill("Current task only");
  await cell.press("Enter");
  await page.getByRole("button",{name:"Text column menu",exact:true}).first().click();
  await page.getByRole("button",{name:"Duplicate column"}).click();
  await expect(row.getByRole("textbox",{name:"Text copy",exact:true})).toHaveValue("Current task only");
  const center=page.getByRole("button",{name:"Column Center",exact:true});
  await center.click();
  await page.getByRole("button",{name:"My templates"}).click();
  await page.getByRole("button",{name:"Save template"}).click();
  await page.getByRole("button",{name:"Close Column Center"}).click();
  await page.goto("/#castle/projects");
  await center.click();
  await page.getByRole("button",{name:"My templates"}).click();
  await page.getByRole("button",{name:"Add to board"}).click();
  await expect(page.locator('tr[data-row="p1"]').getByRole("textbox",{name:"Text",exact:true})).toHaveValue("");
});
