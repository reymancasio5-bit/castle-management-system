import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { selectDemoRole } from "./profile-menu";

function controls(page:Page) {
  const dialog = page.getByRole("dialog");
  const button = (name:string)=>page.getByRole("button",{name,exact:true});
  const item = (name:string)=>page.locator("tr[data-item]").filter({has:button(name)});
  const submit = async (name:string)=>{
    await dialog.getByRole("button",{name,exact:true}).click();
    await expect(dialog).toBeHidden();
  };
  const action = async (row:string,action:string)=>{
    await button("Actions for "+row).click();
    await button(action).click();
  };
  return {button,dialog,item,submit,action};
}

async function importBoard(page:Page) {
  const {button,dialog,submit} = controls(page);
  await page.goto("/#castle/board");
  await button("Import").click();
  await dialog.getByLabel("Excel Or CSV File").setInputFiles({
    name:"Listings.csv",mimeType:"text/csv",
    buffer:Buffer.from("Group,Title,Status,City,Sales,Launch\nInbox,Orchid,Waiting,深圳,Ana,2026-11-08\nInbox,River,Ready,Calgary,Ben,2026-11-09\nLive,Harbor,Ready,Ottawa,Cora,2026-12-12"),
  });
  await dialog.getByLabel("Map Status").selectOption("new:label");
  await dialog.getByLabel("Map Sales").selectOption("new:person-name");
  await dialog.getByLabel("Map City").selectOption("new:text");
  await dialog.getByLabel("Map Launch").selectOption("new:date");
  await submit("Import Board");
  await expect(button("Orchid")).toBeVisible();
}

test("CSV rows become editable items with shared updates, subitems and archive recovery",async({page},info)=>{
  test.setTimeout(65000);
  const {button,dialog,item,submit,action} = controls(page);
  await importBoard(page);
  await page.screenshot({path:info.outputPath("board.png"),animations:"disabled"});
  await button("Orchid").click();
  await dialog.getByLabel("Item Name").fill("兰花");
  await dialog.getByRole("combobox",{name:"Group",exact:true}).selectOption({label:"Live"});
  await dialog.getByLabel("City",{exact:true}).fill("上海");
  await dialog.getByRole("combobox",{name:"Status",exact:true}).selectOption("Ready");
  await dialog.getByLabel("Sales",{exact:true}).fill("Julia");
  await dialog.getByLabel("Launch",{exact:true}).fill("2027-04-09");
  await submit("Save Changes");
  await expect(page.getByRole("table",{name:"Live"})).toContainText("兰花");
  await action("兰花","Add Subitem");
  await dialog.getByLabel("Item Name").fill("Inspect");
  await submit("Add Subitem");
  await button("Subitems for 兰花").click();
  await expect(button("Inspect")).toHaveCount(0);
  await button("Subitems for 兰花").click();
  await expect(button("Inspect")).toBeVisible();
  await button("Updates for 兰花").click();
  const drawer=page.getByRole("dialog",{name:"兰花",exact:true});
  const draft=drawer.getByRole("textbox",{name:"Write an update"});
  await draft.fill("@Rey");
  await expect(drawer.getByRole("option",{name:"Reyman Casio"})).toBeVisible();
  await draft.fill("Ready for inspection");
  await drawer.getByRole("button",{name:"Update",exact:true}).click();
  const card=drawer.getByRole("article").filter({hasText:"Ready for inspection"});
  await card.getByRole("button",{name:"Reply",exact:true}).click();
  const reply=card.getByRole("textbox",{name:"Write a reply"});
  await expect(reply).toBeFocused();
  await reply.fill("已安排。");
  await reply.press("Control+Enter");
  await expect(card.getByText("已安排。")).toBeVisible();
  await button("Close updates").click();
  await expect(drawer).toBeHidden();
  await action("兰花","Archive Item");
  await submit("Archive");
  await expect(button("Inspect")).toHaveCount(0);
  await page.reload();
  await button("Archived Items (2)").click();
  await button("Restore").click();
  await expect(dialog).toContainText("No archived items");
  await page.keyboard.press("Escape");
  await expect(button("Inspect")).toBeVisible();
  await expect(item("兰花").getByLabel("Sales",{exact:true})).toHaveValue("Julia");
  await expect(item("兰花").getByLabel("Launch",{exact:true})).toHaveValue("2027-04-09");
  await expect(item("兰花").getByLabel("City",{exact:true})).toHaveValue("上海");
  await button("Updates for 兰花").click();
  await expect(card.getByText("已安排。")).toBeVisible();
  await expect(drawer.getByRole("article")).toHaveCount(1);
});

test("the same Board updates drawer works in the table, Kanban and shared links",async({page},info)=>{
  test.setTimeout(65000);
  // Exercise the manual fallback without reading or writing the system clipboard.
  await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:undefined}));
  const {button}=controls(page);
  await importBoard(page);
  await button("Updates for Orchid").click();
  const drawer=page.getByRole("dialog",{name:"Orchid",exact:true});
  await expect(drawer.getByText("No Updates Yet")).toBeVisible();
  await expect(page).toHaveURL(/#castle\/board\/[^/]+\/updates\/[^/]+$/);
  const itemLink=page.url();
  const draft=drawer.getByRole("textbox",{name:"Write an update"});
  await draft.fill("@Rey");
  await drawer.getByRole("option",{name:"Reyman Casio"}).click();
  await draft.pressSequentially("Please review");
  await drawer.getByRole("button",{name:"Add emoji"}).click();
  await drawer.getByRole("button",{name:"✅"}).click();
  await button("Update").click();
  const post=drawer.getByRole("article").filter({hasText:"Please review"});
  await expect(post.getByText("@Reyman Casio",{exact:true})).toBeVisible();
  await expect(post).toContainText("✅");
  await post.getByRole("button",{name:"Like",exact:true}).click();
  await expect(post.getByRole("button",{name:"Like 1"})).toHaveAttribute("aria-pressed","true");
  await post.getByRole("button",{name:"Reply",exact:true}).click();
  await post.getByRole("textbox",{name:"Write a reply"}).fill("Attached notes");
  const content="Inspection notes · 已确认";
  await post.getByLabel("Choose attachments").setInputFiles({
    name:"Notes.txt",mimeType:"text/plain",buffer:Buffer.from(content),
  });
  await post.locator("form").getByRole("button",{name:"Reply",exact:true}).click();
  await expect(post.getByText("Attached notes")).toBeVisible();
  await draft.fill("Second update");
  await draft.press("Control+Enter");
  await expect(drawer.getByRole("article").first()).toContainText("Second update");
  await button("Sort Updates").click();
  await button("Oldest First").click();
  await expect(drawer.getByRole("article").first()).toContainText("Please review");
  await drawer.getByLabel("Filter Updates").selectOption("With files");
  await expect(drawer.getByRole("article")).toHaveCount(1);
  await expect(post).toBeVisible();
  await drawer.screenshot({path:info.outputPath("board-updates.png"),animations:"disabled"});
  await post.getByRole("button",{name:"Copy update link",exact:true}).click();
  const copy=drawer.getByLabel("Copy manually");
  await expect(copy).toBeVisible();
  const url=await copy.inputValue();
  expect(url).toBe(itemLink+"/"+encodeURIComponent((await post.getAttribute("data-update"))!));
  await page.goto(url);
  await page.reload();
  await expect(post).toHaveAttribute("data-highlight","true");
  await expect(post.getByRole("button",{name:"Like 1"})).toHaveAttribute("aria-pressed","true");
  await expect(post.getByText("Attached notes")).toBeVisible();
  await drawer.getByRole("button",{name:"Files",exact:true}).click();
  await drawer.getByLabel("Filter Files").selectOption("Updates");
  const download=page.waitForEvent("download");
  await drawer.getByRole("button",{name:/Notes\.txt/}).click();
  const file=await download;
  expect(file.suggestedFilename()).toBe("Notes.txt");
  expect(await readFile(await file.path(),"utf8")).toBe(content);
  await button("Activity Log").click();
  await drawer.getByLabel("Filter Activity").selectOption("Others");
  await expect(drawer.getByText("No Matching Activity")).toBeVisible();
  await drawer.getByLabel("Filter Activity").selectOption("Mine");
  await expect(drawer.getByRole("listitem").first()).toBeVisible();
  await button("Close updates").click();
  await expect(page).toHaveURL(itemLink.split("/updates/")[0]);
  await selectDemoRole(page,"Manager");
  await button("Kanban").click();
  await button("Updates for Orchid").click();
  await drawer.getByLabel("Filter Updates").selectOption("Mentions");
  await expect(post).toBeVisible();
  await expect(drawer.getByRole("article")).toHaveCount(1);
  await expect(post).toHaveAttribute("data-unread","false");
  await expect(post.getByRole("button",{name:"Like 1"})).toHaveAttribute("aria-pressed","false");
  await button("Close updates").click();
  await page.goto("/#castle/dashboard");
  await page.getByRole("button",{name:/Open notifications/}).click();
  await page.getByRole("button",{name:/Open board item .*Orchid/}).click();
  await expect(page).toHaveURL(url);
  await expect(post).toHaveAttribute("data-highlight","true");
});

test("Board, Task and Project drawers keep posts, drafts and filters separate",async({page})=>{
  test.setTimeout(65000);
  const {button,dialog,submit}=controls(page);
  await importBoard(page);
  // Identical display names must not link a Board row to a task.
  await button("Orchid").click();
  await dialog.getByLabel("Item Name").fill("Statement Task");
  await submit("Save Changes");
  const feeds=[
    {page:"board",name:"Statement Task",route:/#castle\/board\/[^/]+\/updates\/[^/]+$/},
    {page:"work",name:"Statement Task",route:/#castle\/work\/updates\/[^/]+$/},
    {page:"projects",name:"Data Operations",route:/#castle\/projects\/updates\/[^/]+$/},
  ];
  const links:string[]=[];
  const draft=dialog.getByRole("textbox",{name:"Write an update"});
  const filter=dialog.getByLabel("Filter Updates");
  for (const feed of feeds) {
    if (feed.page!=="board") await page.goto("/#castle/"+feed.page);
    await button("Updates for "+feed.name).click();
    await expect(page).toHaveURL(feed.route);
    links.push(page.url());
    await expect(dialog).toHaveAccessibleName(feed.name);
    await expect(dialog.getByText("No Updates Yet")).toBeVisible();
    await expect(draft).toHaveValue("");
    await expect(filter).toHaveValue("All");
    await draft.fill("Published on "+feed.page);
    await draft.press("Control+Enter");
    await expect(dialog.getByRole("article")).toContainText("Published on "+feed.page);
    if(feed.page==="projects"){
      await button("Activity Log").click();
      await expect(dialog).not.toContainText("Commented on");
      await dialog.getByRole("button",{name:/^Updates \//}).click();
    }
    await draft.fill("Draft for "+feed.page);
    await filter.selectOption("Mine");
    await dialog.getByRole("button",{name:"Files",exact:true}).click();
    await dialog.getByRole("button",{name:/^Updates \//}).click();
    await expect(draft).toHaveValue("Draft for "+feed.page);
    await expect(filter).toHaveValue("Mine");
    await button("Close updates").click();
    await expect(dialog).toHaveCount(0);
  }
  // Switch directly between links with the previous drawer open.
  for (const [index,feed] of feeds.entries()) {
    await page.goto(links[index]);
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toHaveAccessibleName(feed.name);
    await expect(dialog.getByRole("article")).toHaveCount(1);
    await expect(dialog.getByRole("article")).toContainText("Published on "+feed.page);
    for (const other of feeds.filter(other=>other!==feed)) {
      await expect(draft).not.toHaveValue("Draft for "+other.page);
      await expect(dialog).not.toContainText("Published on "+other.page);
    }
    await draft.fill("Draft for "+feed.page);
  }
});

test("the floating Board selection bar stays in view and exports only the selected row",async({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  await importBoard(page);
  await page.setViewportSize({width:1360,height:500});
  const region=page.getByRole("region",{name:"Board table"});
  const first=region.getByRole("table",{name:"Inbox",exact:true});
  const selected=first.getByRole("checkbox",{name:"Select Orchid",exact:true});
  const bar=page.getByRole("group",{name:"Selected items",exact:true});
  const clear=bar.getByRole("button",{name:"Clear selection"});
  const tableTop=()=>first.evaluate(el=>el.getBoundingClientRect().top);
  const bottomGap=()=>bar.evaluate(el=>innerHeight-el.getBoundingClientRect().bottom);
  await expect(bar).toHaveCount(0);
  await expect(selected).toBeInViewport();
  const top=await tableTop();
  await selected.check();
  await expect(bar).toBeInViewport({ratio:1});
  expect(await tableTop()).toBeCloseTo(top,0);
  const gap=await bottomGap();
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(60);
  await region.evaluate(el=>el.scrollTo(0,el.scrollHeight));
  await expect.poll(()=>region.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await expect(bar).toBeInViewport({ratio:1});
  expect(await bottomGap()).toBeCloseTo(gap,0);
  const download=page.waitForEvent("download");
  await bar.getByRole("button",{name:/^Export/}).click();
  const rows=(await readFile(await (await download).path(),"utf8")).trim().split(/\r?\n/);
  expect(rows).toHaveLength(2);
  expect(rows[1]).toContain("Orchid");
  expect(rows[1]).not.toMatch(/River|Harbor/);
  await clear.click();
  await expect(bar).toHaveCount(0);
  await expect(selected).not.toBeChecked();

  await region.evaluate(el=>el.scrollTo(0,0));
  await selected.check();
  for (const width of [390,320]) {
    await page.setViewportSize({width,height:800});
    await expect(bar).toBeInViewport({ratio:1});
    expect(await bottomGap()).toBeLessThan(60);
    for (const name of ["Duplicate",/^Export/,"Archive","Change","Move To","Delete","Clear selection"]) {
      const control=bar.getByRole("button",{name});
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport({ratio:1});
      await control.click({trial:true});
    }
  }
  await clear.click();
  await expect(bar).toHaveCount(0);
  await expect(selected).not.toBeChecked();
});

test("selection actions and table drag reorder persisted board items",async({page})=>{
  test.setTimeout(52000);
  const {dialog,button,item,submit,action}=controls(page);
  await importBoard(page);
  await item("River").locator("[draggable=true]").dragTo(item("Orchid"));
  const inbox=page.getByRole("table",{name:"Inbox"});
  await expect(inbox.locator("tbody tr[data-item]").first()).toContainText("River");
  await inbox.getByLabel("Select Inbox").check();
  const bulk=page.getByRole("group",{name:"Selected items"});
  await bulk.getByRole("button",{name:"Change",exact:true}).click();
  await dialog.getByLabel("Column").selectOption({label:"City"});
  await dialog.getByLabel("City",{exact:true}).fill("Québec");
  await submit("Apply Changes");
  await expect(inbox.getByLabel("City",{exact:true}).nth(1)).toHaveValue("Québec");
  await inbox.getByLabel("Select Inbox").check();
  await bulk.getByRole("button",{name:"Move To",exact:true}).click();
  await dialog.getByLabel("Group").selectOption({label:"Live"});
  await submit("Move");
  await expect(inbox.locator("tr[data-item]")).toHaveCount(0);
  await action("Orchid","Duplicate Item");
  await submit("Duplicate");
  await expect(button("Orchid")).toHaveCount(2);
  await button("Actions for Orchid").last().click();
  await button("Delete Item").click();
  await submit("Delete");
  await page.reload();
  const live=page.getByRole("table",{name:"Live"});
  await expect(live.locator("tr[data-item]")).toHaveCount(3);
  await expect(button("Orchid")).toHaveCount(1);
  await expect(item("River").getByLabel("City",{exact:true})).toHaveValue("Québec");
  await page.setViewportSize({width:390,height:840});
  await button("River").click();
  await expect(dialog).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("blank boards and copies show workspace access and deletion requires a matching name",async({page})=>{
  const {dialog,button,submit}=controls(page);
  await page.goto("/#castle/board");
  await button("New Board").click();
  await dialog.getByLabel("Board Name").fill("Intake");
  await submit("Create Board");
  await button("New Options").click();
  await button("New Item").click();
  await dialog.getByLabel("Item Name").fill("First Item");
  await submit("Add Item");
  await expect(button("Refresh Board")).toHaveCount(0);
  await button("Board Options").click();
  await expect(button("Share With Workspace")).toHaveCount(0);
  await expect(button("Make Private")).toHaveCount(0);
  await button("Duplicate Board").click();
  await expect(dialog.getByText("Workspace members with Board access can view and edit items on this board.")).toBeVisible();
  await dialog.getByLabel("Board Name").fill("Test Copy");
  await submit("Duplicate Board");
  await page.reload();
  await expect(page.getByRole("heading",{name:"Test Copy"})).toBeVisible();
  await expect(button("First Item")).toBeVisible();
  await button("Board Options").click();
  await button("Delete Board").click();
  await expect(dialog.getByRole("button",{name:"Delete Board"})).toBeDisabled();
  await dialog.getByLabel("Board Name").fill("Test Copy");
  await submit("Delete Board");
  await expect(page.getByRole("heading",{name:"Intake"})).toBeVisible();
  await expect(button("First Item")).toBeVisible();
});

test("personal views restore a search after reload and can be reset or removed",async({page})=>{
  const {button,dialog,submit}=controls(page);
  await importBoard(page);
  const search=page.getByRole("searchbox",{name:"Search items"});
  await search.fill("Orchid");
  await button("Saved Views").click();
  await button("Save Current View").click();
  await dialog.getByLabel("View Name").fill("My Intake");
  await submit("Save View");
  await button("Kanban").click();
  const stack=page.getByRole("combobox",{name:"Stack By"});
  await stack.selectOption({label:"Original Groups"});
  await button("Saved Views").click();
  await button("Save Current View").click();
  await dialog.getByLabel("View Name").fill("By Group");
  await submit("Save View");
  await stack.selectOption({label:"Status"});
  await button("Main Table").click();
  await page.reload();
  await expect(button("River")).toBeVisible();
  await button("Saved Views").click();
  await button("By Group").click();
  await expect(stack).toHaveValue("");
  await button("Saved Views").click();
  await button("My Intake").click();
  await expect(search).toHaveValue("Orchid");
  await expect(button("River")).toHaveCount(0);
  await button("Saved Views").click();
  await button("Reset View").click();
  await expect(button("River")).toBeVisible();
  await button("Saved Views").click();
  await button("Remove view My Intake").click();
  await submit("Remove View");
  await button("Saved Views").click();
  await expect(button("My Intake")).toHaveCount(0);
});
