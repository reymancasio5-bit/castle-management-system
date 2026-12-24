import { expect, test, type Page } from "@playwright/test";
import { checklist, emptyListing, type Listing } from "../src/lib/onboarding";
import { storageKey } from "../src/lib/onboarding-demo";

const route = "/#castle/onboarding";
const desktop = { width: 1902, height: 866 };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const searchBox = (page: Page) => page.getByLabel("Search listings", { exact: true });
const listings = (page: Page) => page.getByRole("table", { name: "Onboarding listings" })
  .getByRole("button", { name: /^Open / });

test("a slow detail request opens one drawer and restores keyboard focus on close", async ({ page }) => {
  await page.goto(route);
  const willow = button(page, "Open Willow House");
  await expect(willow).toBeVisible({ timeout: 15_000 });
  // Hold the demo store's lock to inspect the loading state without a timing assumption.
  const release = await page.evaluateHandle(key => new Promise<() => void>(acquired => {
    void navigator.locks.request(key, () => new Promise<void>(unlock => acquired(unlock)));
  }), storageKey);
  await willow.press("Enter");
  const panel = page.getByRole("dialog");
  await expect(panel).toHaveAttribute("aria-busy", "true");
  const originalId = await panel.getAttribute("id");
  await expect(panel).toContainText("Loading listing");
  await release.evaluate(unlock => unlock());
  await expect(panel).toHaveAccessibleName("Willow House");
  expect(await panel.getAttribute("id")).toBe(originalId);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(willow).toBeFocused();
});

async function expectSingleResult(page: Page) {
  await expect(listings(page)).toHaveCount(1);
  await expect(button(page, "Open Willow House")).toBeVisible();
  await expect(button(page, "Refresh listings")).toHaveCount(0);
  await expect(page.getByText(/1\s*[–-]\s*1 of 1 listing/i)).toHaveCount(0);
  await expect(button(page, "Previous page")).toHaveCount(0);
  await expect(button(page, "Next page")).toHaveCount(0);
}

test("search, keyboard navigation and the detail drawer preserve the listing view", async ({ page }, info) => {
  await page.setViewportSize(desktop);
  await page.goto(route);
  const search = searchBox(page);
  const willow = button(page, "Open Willow House");
  await expect(willow).toBeVisible({ timeout: 15_000 });
  await expect(listings(page)).toHaveCount(7);
  await expect(button(page, "Refresh listings")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath("desktop.png"), animations: "disabled" });
  const searchTop = () => search.evaluate(el => el.getBoundingClientRect().top);
  const initialTop = await searchTop();
  await search.fill("Maya Chen");
  await expectSingleResult(page);
  await expect(search).toBeFocused();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(listings(page)).toHaveCount(7);
  await expect(search).toBeFocused();
  await expect.poll(async () => Math.abs(await searchTop() - initialTop)).toBeLessThan(2);

  await search.fill("Willow");
  await expectSingleResult(page);
  await willow.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Willow House", exact: true });
  await expect(drawer.getByRole("heading", { name: "Onboarding checklist" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("drawer.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(search).toHaveValue("Willow");
  await expectSingleResult(page);
  await button(page, "Clear search").click();
  await expect(listings(page)).toHaveCount(7);
  await button(page, "Pipeline").click();
  const pipeline = page.getByRole("region", { name: "Listing pipeline" });
  await expect(pipeline.getByRole("button", { name: /^Open / })).toHaveCount(7);
  await expect(button(page, "Refresh listings")).toHaveCount(0);
  expect(await pipeline.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("pipeline.png"), animations: "disabled" });

  const lane = (name: string) => pipeline.locator("section").filter({ has: page.getByRole("heading", { name: new RegExp("^" + name) }) });
  await willow.dragTo(lane("Live"));
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Complete the launch checklist");
  await expect(lane("Listing Preparation").getByRole("button", { name: "Open Willow House" })).toBeEnabled();
  await expect(lane("Live")).not.toContainText("Willow House");
});

test("a single listing needs no pagination on desktop or on a narrow dark screen", async ({ page }, info) => {
  const now = new Date().toISOString();
  const listing: Listing = {
    ...emptyListing("e6"), id: "sample-0", name: "Willow House", address: "18 Willow Lane, Toronto",
    stage: "Listing Preparation", contactName: "Maya Chen", contactEmail: "maya.chen@example.com",
    nextStep: "Request updated exterior photos", checklist: checklist.filter(step => step.phase === 0).map(step => step.id),
    followUp: now.slice(0, 10), targetDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    version: 1, archived: false, createdAt: now, updatedAt: now,
  };
  listing.plan.licence = "Not required";
  await page.addInitScript(({ key, item }) => {
    localStorage.setItem(key, JSON.stringify({ listings: [item], history: { [item.id]: [] }, files: {} }));
  }, { key: storageKey, item: listing });
  await page.setViewportSize(desktop);
  await page.goto(route);
  await expectSingleResult(page);
  await expect(searchBox(page)).toHaveValue("");
  await page.screenshot({ path: info.outputPath("single.png"), animations: "disabled" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expectSingleResult(page);
  await expect(button(page, "New Listing")).toBeInViewport({ ratio: 1 });
  await expect(searchBox(page)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("mobile.png"), animations: "disabled" });
  await button(page, "Open Willow House").click();
  const drawer = page.getByRole("dialog", { name: "Willow House", exact: true });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Close dialog" }).click();
  await expect(drawer).toHaveCount(0);
  await expect(button(page, "Open Willow House")).toBeInViewport();

  const filters = button(page, "Filters and sort");
  const stage = page.getByLabel("Filter by stage", { exact: true });
  await expect(stage).toBeHidden();
  await filters.click();
  await stage.selectOption("Live");
  await expect(page.getByRole("heading", { name: "No Matching Listings" })).toBeVisible();
  await filters.click();
  await expect(stage).toBeHidden();
  await button(page, "Clear Filters").click();
  await expectSingleResult(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await filters.click();
  await expect(stage).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("mobile-filters.png"), animations: "disabled" });
});
