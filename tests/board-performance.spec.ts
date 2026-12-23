import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createSeed } from "../src/lib/seed";
import { applyCommand } from "../src/lib/mock-api";
import type { StandaloneBoard } from "../src/lib/domain";

// A wide, grouped import with repeated status fields, like a Monday export.
function makeBoard(ownerId: string): StandaloneBoard {
  const options = ["Ready", "Pending", "Blocked", "Done"];
  const groups = Array.from({length:16}, (_, n) => ({id:"g"+n, name:"Group "+n, color:"#00bb88"}));
  const fields = Array.from({length:23}, (_, n) => ({
    id:"c"+n, name:"Stage "+n, type:"label", width:150, options,
  }));
  return {
    id:crypto.randomUUID(), ownerId, name:"Large board", shared:true, groups,
    columns:[{id:"name", name:"Title", type:"text", width:300},
      {id:"city", name:"City", type:"text", width:150}, ...fields],
    rows:Array.from({length:384}, (_, n) => ({
      id:"r"+n, groupId:groups[Math.floor(n / 24)].id,
      cells:{name:"Home "+n, city:"北京", ...Object.fromEntries(fields.map(c => [c.id,options[n % 4]]))},
    })),
  };
}

for (const dark of [false, true]) {
  test(`imported board summaries stay clear of the frozen columns in ${dark ? "dark" : "light"} mode`, async ({page}) => {
    const workspace = createSeed();
    const board = makeBoard(workspace.viewerId);
    // Keep the first footer in view. Exercise both windowed and small tables.
    board.rows = board.rows.filter((_, i) => i < 8 || (!dark && i >= 24));
    workspace.boards.standalone = [board];
    await page.route("**/api/workspace", route => route.fulfill({json:{mode:"demo", workspace}}));
    await page.addInitScript(value => localStorage.setItem("castle-dark", String(value)), dark);
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.goto("/#castle/board");
    const region = page.getByRole("region", {name:"Board table"});
    const table = region.getByRole("table", {name:"Group 0", exact:true});
    await expect(table.locator("tfoot")).toBeInViewport();
    for (const width of [1440, 390]) {
      await page.setViewportSize({width, height:900});
      for (const left of [225, 3000]) {
        await region.evaluate((el, x) => { el.scrollLeft = x; }, left);
        await expect.poll(() => table.evaluate(el => {
          const header = el.querySelector('th[data-field="name"]')!.getBoundingClientRect();
          const foot = el.querySelector("tfoot")!.getBoundingClientRect();
          const y = foot.top + foot.height / 2;
          const cell = (x:number) => document.elementFromPoint(x,y)?.closest("td");
          const spacer = cell(header.right - 5);
          const data = cell(header.right + 30);
          const field = document.elementFromPoint(header.right + 30,header.top + 10)?.closest("th");
          return {
            frozen: spacer === cell(header.left - 10) && spacer?.getBoundingClientRect().right === header.right,
            opaque: !!spacer && getComputedStyle(spacer).backgroundColor === getComputedStyle(document.body).backgroundColor,
            aligned: !!data?.querySelector(".bd-summary") && data.getBoundingClientRect().left === field?.getBoundingClientRect().left,
          };
        })).toEqual({frozen:true, opaque:true, aligned:true});
      }
    }
  });
}

test("large imported boards keep editors bounded and retain edits across scrolling and slow saves", async ({page}) => {
  test.setTimeout(90000);
  let workspace = createSeed();
  workspace.boards.standalone = [makeBoard(workspace.viewerId)];
  const response = () => ({json:{mode:"api", workspace}});
  await page.route("**/api/workspace", route => route.fulfill(response()));
  let resume!: () => void;
  const pending = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/api/commands", async route => {
    await pending;
    workspace = applyCommand(workspace, route.request().postDataJSON());
    await route.fulfill(response());
  });
  await page.goto("/#castle/board");
  const region = page.getByRole("region", {name:"Board table"});
  const city = region.getByLabel("City", {exact:true}).first();
  await expect(city).toHaveValue("北京", {timeout:30000});
  const editors = region.locator("tbody input, tbody select");
  // Thousands of offscreen form controls used to block the tab for seconds.
  expect(await editors.count()).toBeLessThan(1000);
  await city.fill("上海");
  const last = region.getByRole("button", {name:"Home 383", exact:true});
  await region.evaluate(el => el.scrollTo(el.scrollWidth, el.scrollHeight));
  await expect(last).toBeInViewport();
  await expect(region.getByLabel("Stage 22", {exact:true}).last()).toBeInViewport();
  await expect(city).toBeFocused();
  await expect(city).toHaveValue("上海");
  const saving = page.waitForRequest("**/api/commands");
  await city.blur();
  await saving;
  const saved = page.waitForResponse("**/api/commands");
  try {
    const search = page.getByRole("searchbox", {name:"Search items"});
    await search.fill("Home 121");
    await expect(region.getByRole("button", {name:"Home 121", exact:true})).toBeInViewport();
    await search.clear();
    await region.evaluate(el => el.scrollTo(0, 0));
    const select = region.getByLabel("Select Group 0", {exact:true});
    await select.check();
    await expect(page.getByRole("button", {name:"Export selected (24)"})).toBeVisible();
    expect(await editors.count()).toBeLessThan(1000);
  } finally {
    resume();
  }
  await saved;
  await expect(city).toHaveValue("上海");
  await page.reload();
  await expect(city).toHaveValue("上海");
  const download = page.waitForEvent("download");
  await page.getByRole("button",{name:"Export CSV"}).click();
  const lines = (await readFile(await (await download).path(), "utf8")).split("\r\n");
  expect(lines).toHaveLength(385);
  expect(lines[1]).toContain('"Home 0","上海"');
  expect(lines[384]).toContain('"Group 15","Home 383"');
});

test("large label lists open on demand and a single long group scrolls without losing modal drafts", async ({page}) => {
  const workspace = createSeed();
  const board = makeBoard(workspace.viewerId);
  board.groups = board.groups.slice(0,1);
  for (const row of board.rows) row.groupId = "g0";
  board.columns[1].type = "long-text";
  for (const field of board.columns.slice(2)) {
    field.options = [...field.options!, ...Array.from({length:96}, (_,i) => "Choice "+i)];
  }
  workspace.boards.standalone = [board];
  await page.route("**/api/workspace", route => route.fulfill({json:{mode:"demo",workspace}}));
  await page.goto("/#castle/board");
  const region = page.getByRole("region", {name:"Board table"});
  const group = region.getByRole("button",{name:"Group 0",exact:true});
  await group.click();
  await expect(region.getByRole("table")).toBeHidden();
  await group.click();
  const label = region.getByLabel("Stage 0", {exact:true}).first();
  await expect(label).toHaveValue("Ready");
  expect(await region.locator("option").count()).toBeLessThan(1500);
  await label.focus();
  await label.selectOption("Choice 95");
  await expect(label).toHaveValue("Choice 95");
  await region.evaluate(el => { el.scrollTop = (el.scrollHeight - el.clientHeight) / 2; });
  const middle = region.getByRole("row").filter({has:page.getByRole("button", {name:"Home 192",exact:true})});
  await expect(middle).toBeInViewport();
  await middle.getByRole("button",{name:"City",exact:true}).click();
  const editor = page.getByRole("dialog", {name:"City"});
  await editor.locator("textarea").fill("草稿");
  await region.evaluate(el => el.scrollTo(el.scrollWidth, el.scrollHeight));
  await expect(region.locator(".bd-item-name").last()).toHaveText("Home 383");
  await expect(editor.locator("textarea")).toHaveValue("草稿");
  await editor.getByRole("button",{name:"Close editor"}).click();
  await region.evaluate(el => el.scrollTo(0, 0));
  await expect(label).toHaveValue("Choice 95");
});
