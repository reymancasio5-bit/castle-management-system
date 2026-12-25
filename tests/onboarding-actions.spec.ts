import { expect, test, type Locator, type Page } from "@playwright/test";
import { emptyListing, pageSize } from "../src/lib/onboarding";
import { storageKey } from "../src/lib/onboarding-demo";

const route = "/#castle/onboarding";
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const select = (page: Page, name: string) => page.getByRole("checkbox", { name: "Select " + name, exact: true });
const all = (page: Page) => select(page, "all listings on this page");
const actions = (page: Page) => page.getByRole("group", { name: "Selection actions" });

test("the row menu and drawer act on one listing and permanent deletion removes files and history", async ({ page }) => {
  await page.goto(route);
  await button(page, "Actions for Willow House").click();
  await button(page, "Archive").click();
  await expect(page.getByRole("dialog")).toContainText("18 Willow Lane");
  await button(page, "Confirm Archive").click();
  await expect(button(page, "Open Willow House")).toHaveCount(0);
  await button(page, "Archived").click();
  await button(page, "Actions for Willow House").click();
  await button(page, "Restore").click();
  await button(page, "Confirm Restore").click();
  await expect(page.getByRole("heading", { name: "No Archived Listings" })).toBeVisible();
  await expect(page.getByText(/Archived properties and their activity history/)).toHaveCount(0);
  await button(page, "Listings").click();
  await button(page, "Open Willow House").click();
  const drawer = page.getByRole("dialog", { name: "Willow House" });
  await button(drawer, "Files").click();
  await drawer.getByLabel("Attach files", { exact: true }).setInputFiles({
    name: "agreement.txt", mimeType: "text/plain", buffer: Buffer.from("Demo agreement"),
  });
  await expect(button(drawer, "Download agreement.txt")).toBeVisible();
  await button(drawer, "Onboarding").click();
  await button(drawer, "Delete Listing").click();
  const confirm = page.getByRole("dialog", { name: "Delete listing?" });
  await expect(confirm).toContainText("cannot be undone");
  await button(confirm, "Cancel").click();
  await expect(drawer).toBeVisible();
  await button(drawer, "Delete Listing").click();
  // A failed file transaction must leave the listing and its files available to retry.
  const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), storageKey);
  const before = await saved();
  await page.evaluate(() => {
    Object.defineProperty(indexedDB, "open", { configurable: true, value() { throw new Error("Storage unavailable"); } });
  });
  await button(confirm, "Confirm Delete").click();
  await expect(confirm.getByRole("alert")).toContainText("Could not delete listing files");
  expect(await saved()).toEqual(before);
  await page.evaluate(() => Reflect.deleteProperty(indexedDB, "open"));
  await button(confirm, "Confirm Delete").click();
  await expect(drawer).toHaveCount(0);
  // The listing URL is cleared when the drawer finishes its exit animation.
  await expect(page).toHaveURL(route);
  await page.reload();
  await expect(button(page, "Open Lakeside Loft")).toBeVisible();
  await expect(button(page, "Open Willow House")).toHaveCount(0);
  const remaining = await page.evaluate(async key => {
    const state = JSON.parse(localStorage.getItem(key)!);
    const open = indexedDB.open("castle-board-files");
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      open.onsuccess = () => {
        const request = open.result.transaction("files").objectStore("files").getAllKeys();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        open.result.close();
      };
      open.onerror = () => reject(open.error);
    });
    return { files: state.files["sample-0"], history: state.history["sample-0"], keys };
  }, storageKey);
  expect(remaining.files).toBeUndefined();
  expect(remaining.history).toBeUndefined();
  expect(remaining.keys).toEqual([]);
});

test("bulk actions respect the current filter, allow cancellation and work in Archived", async ({ page }, info) => {
  await page.goto(route);
  await select(page, "Lakeside Loft").check();
  await expect(actions(page)).toContainText("1 listing selected");
  await expect(all(page)).toHaveJSProperty("indeterminate", true);
  await page.getByLabel("Filter by stage").selectOption("Listing Creation");
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await expect(actions(page)).toHaveCount(0);
  await all(page).check();
  await expect(actions(page)).toContainText("2 listings selected");
  await page.screenshot({ path: info.outputPath("selection.png"), animations: "disabled" });
  await button(actions(page), "Archive").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("Archive 2 listings?");
  await expect(dialog).toContainText("Maple Mews");
  await expect(dialog).toContainText("Cedar Ridge Cabin");
  await button(dialog, "Confirm Archive").click();
  await expect(page.getByRole("heading", { name: "No Matching Listings" })).toBeVisible();
  await button(page, "Archived").click();
  await all(page).check();
  await button(actions(page), "Restore").click();
  await button(dialog, "Confirm Restore").click();
  await expect(page.getByRole("heading", { name: "No Archived Listings" })).toBeVisible();
  await button(page, "Listings").click();
  await select(page, "Maple Mews").check();
  await select(page, "Cedar Ridge Cabin").check();
  await button(actions(page), "Archive").click();
  await button(dialog, "Confirm Archive").click();
  await expect(page.locator("tbody tr")).toHaveCount(5);
  await button(page, "Archived").click();
  await all(page).check();
  await button(actions(page), "Delete").click();
  await expect(dialog).toHaveAccessibleName("Delete 2 listings?");
  await button(dialog, "Cancel").click();
  await expect(all(page)).toBeChecked();
  await button(actions(page), "Delete").click();
  await button(dialog, "Confirm Delete").click();
  await expect(page.getByRole("heading", { name: "No Archived Listings" })).toBeVisible();
  await page.reload();
  await expect(page.locator("tbody tr")).toHaveCount(5);
  await expect(button(page, "Open Lakeside Loft")).toBeVisible();
  await expect(button(page, "Open Maple Mews")).toHaveCount(0);
});

test("a new note in another tab prevents deletion of the entire selection", async ({ page, context }) => {
  await page.goto(route);
  await select(page, "Willow House").check();
  await select(page, "Lakeside Loft").check();
  await button(actions(page), "Delete").click();
  const dialog = page.getByRole("dialog", { name: "Delete 2 listings?" });
  await expect(button(dialog, "Confirm Delete")).toBeEnabled();
  const other = await context.newPage();
  await other.goto(route + "/sample-0");
  await button(other, "Activity").click();
  await other.getByLabel("Activity details").fill("Owner requested a new launch date");
  await button(other, "Add Note").click();
  await expect(other.getByLabel("Activity details")).toHaveValue("");
  await expect(dialog.getByRole("alert")).toContainText("A listing changed");
  await expect(button(dialog, "Confirm Delete")).toBeDisabled();
  await button(dialog, "Cancel").click();
  await button(actions(page), "Clear selection").click();
  await expect(page.locator("tbody tr")).toHaveCount(7);
  await expect(actions(page)).toHaveCount(0);
});

test("mobile select-all stays on the current page and deleting the last page returns to the previous one", async ({ page }, info) => {
  const now = new Date().toISOString();
  const listings = Array.from({ length: pageSize + 2 }, (_, i) => ({
    ...emptyListing("e6"), id: "item-" + i, name: "Home " + i, address: i + " Lake Road",
    version: 1, archived: false, createdAt: now, updatedAt: now,
  }));
  await page.addInitScript(({ key, listings }) => {
    localStorage.setItem("castle-dark", "true");
    localStorage.setItem(key, JSON.stringify({ listings, history: {}, files: {} }));
  }, { key: storageKey, listings });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(route);
  await all(page).check();
  await expect(actions(page)).toContainText(pageSize + " listings selected");
  await button(page, "Next page").click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await expect(all(page)).not.toBeChecked();
  await all(page).check();
  await expect(actions(page)).toContainText("2 listings selected");
  await expect(button(actions(page), "Delete")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("mobile-selection.png"), animations: "disabled" });
  await button(actions(page), "Delete").click();
  await button(page, "Confirm Delete").click();
  await expect(page.locator("tbody tr")).toHaveCount(pageSize);
  await expect(actions(page)).toHaveCount(0);
  await expect(button(page, "Next page")).toHaveCount(0);
});
