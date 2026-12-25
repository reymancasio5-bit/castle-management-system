import { expect, test, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { selectDemoRole } from "./profile-menu";

function mondayBook() {
  const rows = [["房源进度"], ["筹备中"], ["Task","城市","签约","分组","Item ID (auto generated)"],
    ["海边小屋","青岛","已发送","A","102"], ["", "", "", "2026-06-01 to 2026-08-02"],
    ["已上线"], ["Task","分组","城市","签约","Item ID (auto generated)","来源"], ["花园","B","成都","完成","103","转介绍"]];
  const updates = [["Item ID", "Update Content", "User", "Post ID", "Parent Post ID"],
    ["102","你好 🌍","测试员","99",""], ["102","原始回复","张三","100","99"]];
  const sheet = (data: string[][]) => strToU8("<worksheet><sheetData>" + data.map((row,i) =>
    '<row r="' + (i+1) + '">' + row.map((text,j) => '<c r="' + String.fromCharCode(65+j) + (i+1) +
      '" t="inlineStr"><is><t>' + text + "</t></is></c>").join("") + "</row>").join("") + "</sheetData></worksheet>");
  return Buffer.from(zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="进度" sheetId="1" r:id="rId1"/><sheet name="Updates" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/><Relationship Id="rId2" Target="worksheets/sheet2.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>'),
    "xl/worksheets/sheet1.xml": sheet(rows),
    "xl/worksheets/sheet2.xml": sheet(updates),
  }));
}

async function openImport(page: Page) {
  await page.getByRole("button",{name:"Import",exact:true}).click();
  return page.getByRole("dialog",{name:"Import CSV Or Excel",exact:true});
}

async function expectBoard(page: Page, name: string) {
  await expect(page.getByRole("heading",{name,level:1,exact:true})).toBeVisible({timeout:15000});
  const boards = page.getByRole("navigation",{name:"Boards",exact:true});
  await expect(boards.getByRole("link",{name,exact:true}).and(boards.locator('[aria-current="page"]'))).toBeVisible();
}

test("employees import grouped Excel items with Chinese fields and linked updates", async ({page}) => {
  await page.goto("/#castle/board");
  await selectDemoRole(page,"Employee");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveAttribute("title", "Joey");
  await expect(page.locator(".castle-sidebar").getByRole("button",{name:"Tasks",exact:true})).toBeVisible();
  const dialog = await openImport(page);
  await expect(dialog.getByLabel("Excel Or CSV File")).toBeVisible();
  await expect(dialog).not.toContainText("Choose a monday.com workbook");
  await dialog.getByLabel("Excel Or CSV File").setInputFiles({
    name:"board.xlsx", mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer:mondayBook(),
  });
  await expect(dialog.getByLabel("Worksheet")).toHaveValue("0");
  await expect(dialog.getByLabel("Header Row")).toHaveValue("3");
  await expect(dialog.getByLabel("Board Name")).toHaveValue("房源进度");
  await expect(dialog.getByLabel("Share With Workspace")).toHaveCount(0);
  await expect(dialog.getByText("Workspace members with Board access can view and edit imported items.")).toBeVisible();
  await expect(dialog.getByText("monday.com · 2 items",{exact:true})).toBeVisible();
  await expect(dialog.getByLabel("Map Task")).toHaveValue("name");
  await expect(dialog.getByLabel("Map 分组")).toHaveValue("new:label");
  await expect(dialog.getByLabel("Map Board group")).toHaveValue("@group");
  await expect(dialog.getByLabel(/Link 2 updates and replies by item ID/)).toBeChecked();
  await dialog.getByRole("button",{name:"Import Board"}).click();
  await expect(dialog).toHaveCount(0);
  await expectBoard(page,"房源进度");
  const pending = page.getByRole("table",{name:"筹备中",exact:true});
  const live = page.getByRole("table",{name:"已上线",exact:true});
  await expect(pending.getByLabel("城市",{exact:true})).toHaveValue("青岛");
  await expect(live.getByLabel("城市",{exact:true})).toHaveValue("成都");
  await expect(live.getByLabel("分组",{exact:true})).toHaveValue("B");
  await expect(live.getByLabel("来源",{exact:true})).toHaveValue("转介绍");
  await pending.getByRole("button",{name:"Updates for 海边小屋"}).click();
  const drawer=page.getByRole("dialog",{name:"海边小屋",exact:true});
  const post=drawer.getByRole("article");
  await expect(post).toHaveCount(1);
  await expect(post).toContainText("你好 🌍");
  await expect(post).toContainText("测试员");
  await expect(post).toContainText("原始回复");
  await post.getByRole("button",{name:"Like",exact:true}).click();
  await expect(post.getByRole("button",{name:"Like 1"})).toHaveAttribute("aria-pressed","true");
  await post.getByRole("button",{name:"Reply",exact:true}).click();
  const reply=post.getByRole("textbox",{name:"Write a reply"});
  await reply.fill("新的回复");
  await reply.press("Control+Enter");
  await expect(post.getByText("新的回复")).toBeVisible();
  await page.reload();
  await expect(post).toHaveCount(1);
  await expect(post).toContainText("原始回复");
  await expect(post.getByText("新的回复")).toBeVisible();
  await expect(post.getByRole("button",{name:"Like 1"})).toBeVisible();
});

test("Plaky custom fields, dates and edits persist across reload, paging and search", async ({page}) => {
  await page.goto("/#castle/board");
  const dialog = await openImport(page);
  await dialog.getByLabel("Excel Or CSV File").setInputFiles({
    name:"Listings.csv", mimeType:"text/csv",
    buffer:Buffer.from("Group,Item/Subitem Id,Title,Review,Due date,Details\n" +
      Array.from({length:115},(_,i) => 'Open,00' + i + ',房间' + i + ',' + (i === 114 ? "Done" : "Pending") + ',04/09/2026,"Line 1,\nLine 2"').join("\n")),
  });
  await expect(dialog.getByText("Plaky · 115 items",{exact:true})).toBeVisible();
  await expect(dialog.getByLabel("Text Encoding")).toHaveValue("auto");
  await expect(dialog.getByLabel("Date Order")).toHaveValue("dmy");
  await expect(dialog.getByLabel("Map Group")).toHaveValue("@group");
  await expect(dialog.getByLabel("Map Title")).toHaveValue("name");
  await expect(dialog.getByLabel("Map Details")).toHaveValue("new:long-text");
  await expect(dialog.getByLabel("Map Review")).toHaveValue("new:label");
  await expect(dialog.getByLabel("Map Due date")).toHaveValue("new:date");
  await dialog.getByRole("button",{name:"Import Board"}).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expectBoard(page,"Listings");
  const group = page.getByRole("table",{name:"Open",exact:true});
  const ids = group.getByLabel("Item/Subitem Id",{exact:true});
  const more = page.getByRole("button",{name:/Show more items/});
  await expect(ids).toHaveCount(40);
  await more.click();
  await expect(ids).toHaveCount(80);
  await more.click();
  await expect(ids.last()).toHaveValue("00114");
  const search = page.getByRole("searchbox",{name:"Search items"});
  await search.fill("房间13");
  await expect(ids).toHaveValue("0013");
  await expect(group.getByLabel("Due date",{exact:true})).toHaveValue("2026-09-04");
  await expect(group.locator("tbody").getByRole("button",{name:"Details",exact:true})).toContainText("Line 1, Line 2");
  const review = group.getByLabel("Review",{exact:true});
  await review.selectOption("Done");
  await expect(review).toHaveValue("Done");
  await page.reload();
  await search.fill("房间13");
  await expect(review).toHaveValue("Done");
});

test("the board list switches boards independently of the main rail on desktop and mobile", async ({page}) => {
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  await page.goto("/#castle/board");
  for (const name of ["Team intake", "跟进"]) {
    const dialog = await openImport(page);
    await dialog.getByLabel("Excel Or CSV File").setInputFiles({
      name:"Board.csv", mimeType:"text/csv", buffer:Buffer.from("Title,Section,Person,Status\nHome,Open,李小明,Waiting"),
    });
    await dialog.getByLabel("Board Name").fill(name);
    await dialog.getByLabel("Map Person").selectOption("new:person-name");
    await dialog.getByRole("button", {name:"Import Board"}).click();
    await expectBoard(page,name);
  }
  const find = page.getByRole("searchbox",{name:"Find a board"});
  await find.fill("Team");
  await expect(page.getByRole("link",{name:"跟进"})).toHaveCount(0);
  await page.getByRole("link",{name:"Team intake"}).click();
  await find.clear();
  await expectBoard(page,"Team intake");
  await expect(page.getByText("李小",{exact:true})).toBeVisible();
  const region = page.getByRole("region",{name:"Board table"});
  const oldWidth = await region.evaluate(node => node.clientWidth);
  await page.getByRole("button",{name:"Hide board list"}).click();
  await expect.poll(() => region.evaluate(node => node.clientWidth)).toBeGreaterThan(oldWidth + 150);
  await page.reload();
  await expect(page.getByRole("navigation",{name:"Boards"})).toBeHidden();
  await expect(page.getByRole("button",{name:"Expand navigation"})).toBeVisible();
  await page.getByRole("button",{name:"Show board list"}).click();
  await expectBoard(page,"Team intake");
  await page.getByRole("button",{name:"New Options",exact:true}).click();
  await page.getByRole("button",{name:"New Item",exact:true}).click();
  const form = page.getByRole("dialog",{name:"New Item"});
  await form.getByLabel("Item Name").fill("夜间检查");
  await form.getByRole("button",{name:"Add Item"}).click();
  await expect(page.getByRole("button",{name:"夜间检查",exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"Show boards"}).click();
  await page.getByRole("dialog",{name:"Boards"}).getByRole("link",{name:"跟进"}).click();
  await expect(page.getByRole("heading",{level:1,name:"跟进"})).toBeVisible();
  await expect(page.getByRole("button",{name:"夜间检查",exact:true})).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

// Optional local verification with real exports. Keep personal data out of snapshots and traces.
if (process.env.CASTLE_TEST_EXPORTS) {
  test.use({trace:"off", screenshot:"off", video:"off"});
  test.describe("local exports", () => {
    test("complete files survive a browser-only import and reload", async ({page, baseURL}) => {
      test.setTimeout(120000);
      expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
      await page.route("**/*", route => {
        const req = route.request();
        return req.method() === "GET" && new URL(req.url()).origin === baseURL ? route.continue() : route.abort();
      });
      const initial = page.waitForResponse("**/api/workspace");
      await page.goto("/#castle/board");
      expect((await (await initial).json()).mode).toBe("demo");
      for (const file of process.env.CASTLE_TEST_EXPORTS!.split(";")) {
        const dialog = await openImport(page);
        await dialog.getByLabel("Excel Or CSV File").setInputFiles(file);
        const confirm = dialog.getByRole("button",{name:"Import Board"});
        await expect(confirm).toBeEnabled({timeout:15000});
        const name = await dialog.getByLabel("Board Name").inputValue();
        const summary = await dialog.locator("strong").first().innerText();
        expect(summary).toMatch(/ · \d+ items?$/);
        await confirm.click();
        await expect(dialog).toHaveCount(0,{timeout:15000});
        await page.reload();
        await expectBoard(page,name);
        const main = page.getByRole("main");
        await expect(main.getByText(summary.split(" · ")[1],{exact:true}).first()).toBeVisible();
        const corrupted = await main.evaluate(node => (node as HTMLElement).innerText.includes("\uFFFD") ||
          Array.from(node.querySelectorAll("input")).some(field => field.value.includes("\uFFFD")));
        expect(corrupted).toBe(false);
        console.log(summary, "reloaded");
      }
    });
  });
}
