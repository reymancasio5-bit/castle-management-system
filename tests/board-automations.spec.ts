import { expect, test } from "@playwright/test";
import { createSeed } from "../src/lib/seed";

test("listing automations route new work, verification and a saved notification to the right people", async ({ page }, info) => {
  test.setTimeout(60_000);
  page.setDefaultTimeout(9000);
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const submit = async (name: string) => {
    await dialog.getByRole("button", { name, exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  const tracker = "New Listings Creation Tracker";
  const item = "Unit 307";
  await page.goto("/#castle/board");
  await button("Import").click();
  await dialog.getByLabel("Excel Or CSV File").setInputFiles({
    name: tracker + ".csv", mimeType: "text/csv",
    buffer: Buffer.from("Group,Title,Type,Listing Status\nInbox,Cedar,New Listing,Verified\nInbox,River,Relist,Pending Verification"),
  });
  await dialog.getByLabel("Map Type").selectOption("new:label");
  await dialog.getByLabel("Map Listing Status").selectOption("new:label");
  await submit("Import Board");
  await expect(page.getByRole("heading", { name: tracker })).toBeVisible();

  await button("Automate").click();
  const creation = dialog.getByRole("article", { name: "Listing creation" });
  await expect(creation).toContainText("When an item is added");
  await expect(creation).toContainText("Create a task for Ahl");
  const verification = dialog.getByRole("article", { name: "Listing verification" });
  await expect(verification).toContainText(/Listing Status changes to .*Pending Verification/);
  await expect(verification).toContainText("Create a task for Reyman Casio");
  await page.screenshot({path: info.outputPath("tracker-rules.png"), animations: "disabled"});
  await button("Edit Listing verification").click();
  await expect(dialog.getByRole("combobox", { name: "Assignee" })).toHaveValue("e2");
  await page.screenshot({path: info.outputPath("verify-editor.png"), animations: "disabled"});
  await button("Cancel edit").click();
  await button("Add automation").click();
  await dialog.getByLabel("Automation name").fill("Alert the coordinator");
  await dialog.getByRole("combobox", { name: "Action", exact: true }).selectOption("notify");
  await dialog.getByRole("combobox", { name: "Recipient" }).selectOption({ label: "Arfey Li" });
  await dialog.getByLabel("Message").fill("Added {item} to the tracker");
  await submit("Save Automations");

  await page.reload();
  await button("Automate").click();
  await expect(dialog.getByRole("article", { name: "Alert the coordinator" })).toContainText("Notify Arfey Li");
  await submit("Cancel");
  await page.getByRole("table", { name: "Inbox" }).getByRole("button", { name: /Add Item/ }).click();
  await dialog.getByLabel("Item Name").fill(item);
  await dialog.getByRole("combobox", { name: "Type", exact: true }).selectOption("Relist");
  await submit("Add Item");
  await button(item).click();
  await dialog.getByRole("combobox", { name: "Listing Status" }).selectOption("Pending Verification");
  await submit("Save Changes");

  await page.goto("/#castle/work");
  for (const [title, person] of [["Create listing — " + item, "Ahl"], ["Verify listing — " + item, "Reyman Casio"]]) {
    const assignee = page.getByLabel("Assignee for " + title, { exact: true });
    await expect(assignee).toHaveCount(1);
    await expect(assignee.locator("option:checked")).toHaveText(person);
  }
  await page.getByRole("button", { name: /Open notifications/ }).click();
  await expect(page.getByRole("button", { name: /Open board item .*Added Unit 307 to the tracker/ })).toBeVisible();
  await button("Close notifications").click();
  await button("Updates for Verify listing — " + item).click();
  await page.getByRole("link", { name: tracker + " · " + item }).click();
  await expect(page.getByRole("dialog", { name: item, exact: true })).toBeVisible();
});

test("invited assignees and queued work are visible from the mobile tracker and Tasks", async ({ page }, info) => {
  const seed = createSeed();
  seed.employees.find(p => p.id === "e4")!.name = "Another user";
  seed.invitations.push({
    id: crypto.randomUUID(), name: "Ahl", role: "Employee", email: "invite@example.org",
    status: "Pending", createdAt: new Date().toISOString(),
  });
  seed.boards.standalone = [{
    id: crypto.randomUUID(), name: "New Listings Creation Tracker", ownerId: seed.viewerId, shared: true,
    columns: [
      { id: "name", name: "Title", width: 300, type: "text" },
      { id: "status", name: "Listing Status", width: 170, type: "label", options: ["Pending Verification", "Verified"] },
    ],
    rows: [], groups: [{ id: "todo", name: "To do", color: "#9252cc" }],
  }];
  await page.addInitScript(state => {
    const key = "castle.synthetic-workspace.v2";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state));
    localStorage.setItem("castle-dark", "true");
  }, seed);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto("/#castle/board");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await button("Automate").click();
  await expect(dialog).toContainText("Tasks will wait for Ahl");
  await button("Edit Listing creation").click();
  await expect(dialog.getByRole("combobox", { name: "Assignee" }).locator("option:checked")).toHaveText("Ahl (invited)");
  const enabled = dialog.getByRole("checkbox", { name: "Enabled" });
  await enabled.uncheck();
  await enabled.check();
  await page.screenshot({path: info.outputPath("mobile-invited.png"), animations: "disabled"});
  await button("Save Automations").click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: /Add Item/ }).click();
  await dialog.getByLabel("Item Name").fill("Oak Avenue");
  await button("Add Item").click();
  await expect(dialog).toBeHidden();
  await page.goto("/#castle/work");
  await button("Queued (1)").click();
  await expect(dialog).toContainText("Ahl");
  await dialog.getByRole("link", { name: "Create listing — Oak Avenue" }).click();
  await expect(page.getByRole("dialog", { name: "Oak Avenue", exact: true })).toBeVisible();
});

test("editing and pausing tracker rules affects the next inline change after reload", async ({ page }) => {
  const seed = createSeed();
  seed.boards.standalone = [{
    id: crypto.randomUUID(), name: "New Listings Creation Tracker", ownerId: seed.viewerId, shared: true,
    columns: [
      { id: "name", name: "Title", width: 300, type: "text" },
      { id: "status", name: "Listing Status", width: 170, type: "label", options: ["Pending Verification", "Verified"] },
    ],
    rows: [{ id: "old", cells: { name: "Oak Avenue" } }], groups: [],
  }];
  await page.addInitScript(state => {
    const key = "castle.synthetic-workspace.v2";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state));
  }, seed);
  await page.goto("/#castle/board");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const toggle = dialog.getByRole("switch", { name: "Enable Listing creation" });
  await button("Automate").click();
  await toggle.click();
  await button("Edit Listing verification").click();
  await dialog.getByRole("combobox", { name: "Assignee" }).selectOption({ label: "Julia" });
  await dialog.getByRole("combobox", { name: "Priority" }).selectOption("High");
  await dialog.getByLabel("Task title").fill("Review {item}");
  await button("Done").click();
  await button("Save Automations").click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await button("Automate").click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await button("Cancel").click();
  const status = page.getByRole("combobox", { name: "Listing Status" });
  await status.selectOption("Pending Verification");
  await expect(status).toHaveValue("Pending Verification");
  await page.getByRole("navigation", { name: "Castle workspace" }).getByRole("button", { name: "Tasks" }).click();
  await expect(page.getByLabel("Assignee for Review Oak Avenue")).toHaveValue("e7");
  await expect(page.getByLabel("Priority for Review Oak Avenue")).toHaveValue("High");
});
