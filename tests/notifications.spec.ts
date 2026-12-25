import { expect, test, type Locator, type Page } from "@playwright/test";
import { emptyListing } from "../src/lib/onboarding";
import { createSeed } from "../src/lib/seed";

test.use({ viewport: { width: 1907, height: 865 }, reducedMotion: "reduce" });

const dashboard = "/#castle/dashboard";
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const bell = (page: Page) => page.getByRole("button", { name: /^Open notifications\b/ });
const panel = (page: Page) => page.getByRole("dialog", { name: "Notifications", exact: true });
const taskLinks = (page: Page) => panel(page).getByRole("button", { name: /^Open task\b/ });

// Intercept the entire API for authenticated scenarios. Track ordinary
// notification sync separately from the scoped onboarding feed.
async function mockSignedInWorkspace(page: Page) {
  const workspace = createSeed();
  workspace.notifications = workspace.notifications.filter(item => item.recipientId === workspace.viewerId);
  const fixture = { workspace, signedIn: true, requests: [] as string[], alerts: [] as typeof workspace.notifications };
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/notifications/onboarding") {
      if (!fixture.signedIn) return route.fulfill({ status: 401, json: {} });
      if (request.method() === "POST") {
        const action = request.postDataJSON();
        for (const item of fixture.alerts) {
          if (action.type === "markAllAlerts") item.read = true;
          else if (item.id === action.id) item.read = action.read;
        }
      }
      return route.fulfill({ json: { viewerId: workspace.viewerId, alerts: fixture.alerts } });
    }
    if (request.method() !== "GET" || !["/api/workspace", "/api/notifications/status"].includes(path)) {
      return route.abort();
    }
    fixture.requests.push(path);
    if (!fixture.signedIn) return route.fulfill({
      status: 401, json: { error: { code: "SIGN_IN_REQUIRED", message: "Sign in to open Castle." } },
    });
    if (path === "/api/workspace") return route.fulfill({ json: { mode: "api", localAuth: true, workspace } });
    const items = workspace.notifications;
    const latest = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0];
    return route.fulfill({ json: {
      viewerId: workspace.viewerId, total: items.length,
      unread: items.filter(item => !item.read).length, latestId: latest?.id ?? null,
    } });
  });
  await page.goto(dashboard);
  await expect(bell(page)).toHaveAccessibleName("Open notifications, 3 unread notifications");
  fixture.requests.length = 0;
  return fixture;
}

test("the signed-in bell polls for onboarding alerts separately and removes resolved reminders", async ({ page }) => {
  await page.clock.install();
  const { workspace, alerts, requests } = await mockSignedInWorkspace(page);
  alerts.push({
    id: "ob:listing-1:yellow", listingId: "listing-1", kind: "Reminder", read: false,
    recipientId: workspace.viewerId, title: "Preparation", body: "Review the listing", createdAt: new Date().toISOString(),
  });
  await page.clock.fastForward(31_000);
  await expect(bell(page)).toHaveAccessibleName("Open notifications, 4 unread notifications");
  await bell(page).click();
  await panel(page).getByRole("button", { name: /^Mark as read.*Preparation/ }).click();
  await expect(bell(page)).toHaveAccessibleName("Open notifications, 3 unread notifications");
  expect(alerts[0].read).toBe(true);
  alerts.length = 0;
  await page.clock.fastForward(31_000);
  await expect(panel(page).getByRole("button", { name: /^Open listing/ })).toHaveCount(0);
  expect(requests).not.toContain("/api/workspace");
});

test("demo onboarding alerts persist read state and open the affected listing", async ({ page }) => {
  const now = new Date().toISOString();
  const listing = {
    ...emptyListing("e1"), id: "alert-demo", name: "Overdue test listing", address: "1 Test Lane",
    createdAt: now, updatedAt: now, version: 1, archived: false,
  };
  listing.plan.start = "2025-01-02";
  await page.addInitScript(row => {
    const key = "castle.demo-listings.v1";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      listings: [row], history: { [row.id]: [] }, files: {},
    }));
  }, listing);
  await page.goto(dashboard);
  await bell(page).click();
  const link = panel(page).getByRole("button", { name: /^Open listing.*Overdue test listing/ });
  await expect(link).toHaveCount(1);
  await button(panel(page), "Mark All As Read").click();
  await expect(bell(page)).toHaveAccessibleName("Open notifications");
  await page.reload();
  await bell(page).click();
  await panel(page).getByRole("button", { name: /^Mark as unread.*Overdue test listing/ }).click();
  await expect(bell(page)).toHaveAccessibleName("Open notifications, 1 unread notification");
  await link.click();
  await expect(page).toHaveURL(/#castle\/onboarding\/alert-demo$/);
  await expect(bell(page)).toHaveAccessibleName("Open notifications");
});

test("opening the signed-in bell picks up a new notification without reloading the workspace page", async ({ page }) => {
  const { workspace, requests } = await mockSignedInWorkspace(page);
  const search = page.getByRole("searchbox", { name: "Search task register" });
  await search.fill("Statement Task");
  const reloads: string[] = [];
  page.on("request", request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) reloads.push(request.url());
  });
  workspace.notifications.unshift({
    id: "new-mention", recipientId: workspace.viewerId, projectId: "p1", read: false, kind: "Mention",
    title: "Reyman Casio mentioned you", body: "Review the new guest handover", createdAt: new Date().toISOString(),
  });
  await bell(page).click();
  await expect(panel(page).getByRole("button", { name: /^Open project\b/ })).toBeVisible();
  await expect(bell(page)).toHaveAccessibleName("Open notifications, 4 unread notifications");
  const statusIndex = requests.indexOf("/api/notifications/status");
  expect(statusIndex).toBeGreaterThanOrEqual(0);
  expect(requests.lastIndexOf("/api/workspace")).toBeGreaterThan(statusIndex);
  await expect(search).toHaveValue("Statement Task");
  expect(reloads).toEqual([]);
});

test("a revoked session hides signed-in notifications and returns to sign-in", async ({ page }) => {
  const fixture = await mockSignedInWorkspace(page);
  fixture.signedIn = false;
  await bell(page).click();
  await expect(page.getByRole("heading", { name: "Sign In To Castle" })).toBeVisible();
  expect(fixture.requests).toContain("/api/notifications/status");
  await expect(panel(page)).toHaveCount(0);
  await expect(bell(page)).toHaveCount(0);
  await expect(page.getByText("Statement Task", { exact: true })).toHaveCount(0);
});

test("the closed bell checks for delivery without fetching unchanged workspaces", async ({ page }) => {
  await page.clock.install();
  const { workspace, requests } = await mockSignedInWorkspace(page);
  // Finish the first poll before advancing the simulated interval again.
  const firstPoll = page.waitForResponse("**/api/notifications/status");
  await page.clock.fastForward(31_000);
  await (await firstPoll).finished();
  await expect.poll(() => requests).toEqual(["/api/notifications/status"]);
  workspace.notifications.unshift({
    id: "reminder", recipientId: workspace.viewerId, read: false, kind: "Reminder",
    title: "Changes requested", body: "Check the owner sign-off", createdAt: new Date().toISOString(),
  });
  await page.clock.fastForward(31_000);
  await expect(bell(page)).toHaveAccessibleName("Open notifications, 4 unread notifications");
  await expect(panel(page)).toHaveCount(0);
  expect(requests.filter(path => path === "/api/workspace")).toHaveLength(1);
});

test("older Inbox bookmarks open the panel and a long list fits a small phone", async ({ page }) => {
  const workspace = createSeed();
  workspace.notifications = Array.from({ length: 101 }, (_, i) => ({
    id: "reminder-" + i, recipientId: workspace.viewerId, read: false, kind: "Reminder",
    title: "Changes requested", body: "x".repeat(120), createdAt: new Date().toISOString(),
  }));
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/#castle/inbox");
  const notifications = panel(page);
  await expect(notifications).toBeInViewport({ ratio: .99 });
  await expect(page).toHaveURL(/#castle\/dashboard$/);
  await expect(bell(page)).toHaveText("99+");
  await expect(notifications.getByRole("listitem")).toHaveCount(20);
  await button(notifications, "Show More").click();
  await expect(notifications.getByRole("listitem")).toHaveCount(40);
  await expect(button(notifications, "Close notifications")).toBeInViewport();
  expect(await notifications.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button(notifications, "Notification settings").click();
  await expect(notifications).toBeHidden();
  await expect(page.getByRole("heading", { name: "Notification Preferences" })).toBeVisible();
});

test("the bell opens a nonmodal panel and a notification opens its task over the dashboard", async ({ page }, info) => {
  await page.goto(dashboard);
  const overview = page.getByRole("heading", { name: "Organization Overview" });
  const navigation = page.getByRole("navigation", { name: "Castle workspace" });
  const trigger = bell(page);
  const notifications = panel(page);
  await expect(overview).toBeVisible();
  await expect(navigation).toBeVisible();
  await expect(navigation).not.toContainText("Inbox");
  await expect(trigger).toHaveAccessibleName("Open notifications, 3 unread notifications");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  const url = page.url();
  await trigger.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(notifications).toBeInViewport({ ratio: .99 });
  await expect(notifications).not.toHaveAttribute("aria-modal", "true");
  await expect(taskLinks(page)).toHaveCount(3);
  await expect(page).toHaveURL(url);
  const anchor = await trigger.boundingBox();
  const box = await notifications.boundingBox();
  if (!anchor || !box) throw new Error("Could not measure the notifications panel.");
  expect(box.y).toBeGreaterThanOrEqual(anchor.y + anchor.height - 4);
  expect(Math.abs(box.x + box.width - anchor.x - anchor.width)).toBeLessThan(110);
  await page.screenshot({ path: info.outputPath("desktop.png"), animations: "disabled" });

  await page.keyboard.press("Escape");
  await expect(notifications).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await expect(notifications).toBeVisible();
  await overview.click({ position: { x: 8, y: 8 } });
  await expect(notifications).toBeHidden();
  await trigger.click();
  await expect(notifications).toBeVisible();
  await trigger.click();
  await expect(notifications).toBeHidden();
  await trigger.click();
  await taskLinks(page).first().click();
  await expect(notifications).toBeHidden();
  const task = page.getByRole("dialog", { name: /^(Statement Task|Listing Creation Task|Cleaning Coordination Task)$/ });
  await expect(task).toBeVisible();
  await expect(page).toHaveURL(url);
  await button(task, "Close updates").click();
  await expect(overview).toBeVisible();
  await expect(trigger).toHaveAccessibleName("Open notifications, 2 unread notifications");
});

test("read and unread changes survive reload and the Unread view follows the count", async ({ page }, info) => {
  await page.goto(dashboard);
  const trigger = bell(page);
  const notifications = panel(page);
  const markRead = notifications.getByRole("button", { name: /^Mark as read\b/i });
  const markUnread = notifications.getByRole("button", { name: /^Mark as unread\b/i });
  await trigger.click();
  await markRead.first().click();
  await expect(trigger).toHaveAccessibleName("Open notifications, 2 unread notifications");
  await expect(markUnread.first()).toBeFocused();
  await button(notifications, "Unread").click();
  await expect(taskLinks(page)).toHaveCount(2);
  await expect(markUnread).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("unread.png"), animations: "disabled" });
  await markRead.first().press("Enter");
  await expect(button(notifications, "Unread")).toBeFocused();
  await expect(taskLinks(page)).toHaveCount(1);
  await button(notifications, "All").click();
  await markUnread.first().click();
  await expect(trigger).toHaveAccessibleName("Open notifications, 2 unread notifications");
  await page.reload();
  await expect(trigger).toHaveAccessibleName("Open notifications, 2 unread notifications");
  await trigger.click();
  await button(notifications, "All").click();
  await expect(markUnread).toHaveCount(1);
  await markUnread.click();
  await expect(markRead).toHaveCount(3);
  await page.reload();
  await expect(trigger).toHaveAccessibleName("Open notifications, 3 unread notifications");
  await trigger.click();
  await button(notifications, "Mark All As Read").click();
  await expect(trigger).toHaveAccessibleName("Open notifications");
  await button(notifications, "Unread").click();
  await expect(notifications).toContainText(/You[’']re all caught up\./);
  await expect(taskLinks(page)).toHaveCount(0);
  await button(notifications, "All").click();
  await expect(markUnread).toHaveCount(3);
  await button(notifications, "Close notifications").click();
  await expect(notifications).toBeHidden();
  await page.reload();
  await expect(trigger).toHaveAccessibleName("Open notifications");
});

test("a demo manager with no messages sees an empty panel without other users' notifications", async ({ page }, info) => {
  const workspace = createSeed();
  workspace.viewerId = "e2";
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.goto(dashboard);
  await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
  await button(page, "Open notifications").click();
  await expect(panel(page)).toContainText("No Notifications Yet");
  await expect(panel(page)).not.toContainText("Assignments, mentions, reminders");
  await expect(taskLinks(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("empty.png"), animations: "disabled" });
});

test("the dark mobile panel fits the viewport and opens projects without leaving Tasks", async ({ page }, info) => {
  const workspace = createSeed();
  workspace.notifications.unshift({
    id: "project-note", recipientId: workspace.viewerId, projectId: "p1", read: false, kind: "Mention",
    title: "Reyman Casio mentioned you", body: "Data Operations", createdAt: new Date().toISOString(),
  });
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#castle/work");
  await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
  await button(page, "Open navigation").click();
  const drawer = page.getByRole("dialog", { name: "Navigation", exact: true });
  await expect(drawer).toBeVisible();
  await expect(drawer).not.toContainText("Inbox");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await bell(page).click();
  const notifications = panel(page);
  await expect(notifications).toBeInViewport({ ratio: .99 });
  await expect(button(notifications, "Close notifications")).toBeInViewport({ ratio: 1 });
  expect(await notifications.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page).toHaveURL(/#castle\/work$/);
  await page.screenshot({ path: info.outputPath("mobile.png"), animations: "disabled" });
  await notifications.getByRole("button", { name: /^Open project\b/ }).click();
  await expect(notifications).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Data Operations", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#castle\/work$/);
});
