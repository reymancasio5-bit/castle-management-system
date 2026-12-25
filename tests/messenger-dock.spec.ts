import { expect, test, type Page } from "@playwright/test";
import type { ChatSync } from "../src/lib/messenger";
import { createSeed } from "../src/lib/seed";

const conversationId = "fd83316b-1b64-4ad9-b699-f30d894e10e3";
const body = "The statement is ready for review.";

async function openWorkspace(page: Page, path = "team", blocked = false) {
  const workspace = createSeed();
  const [viewer, teammate] = workspace.employees;
  if (blocked) {
    workspace.viewerId = teammate.id;
    teammate.pageAccess = { messages: false };
  }
  const latest = { id: "1", senderId: teammate.id, body, createdAt: new Date().toISOString() };
  const sync: ChatSync = {
    viewerId: viewer.id, incoming: null,
    contacts: workspace.employees.map(({ id, name, initials, team, color }) =>
      ({ id, name, initials, team, color, lastActive: null })),
    conversations: [{
      id: conversationId, name: null, memberIds: [viewer.id, teammate.id], latest,
      pinned: false, muted: false, archived: false, archivedCount: 0, hidden: false,
      lastMessageId: latest.id, unread: 1, typing: [], readThrough: {}, version: "1",
    }],
  };
  const requests: string[] = [];
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/workspace") return route.fulfill({ json: { mode: "api", localAuth: true, workspace } });
    if (path !== "/api/messenger") return route.abort();
    const command = route.request().postDataJSON();
    requests.push(command.type);
    if (blocked) return route.abort();
    if (command.type === "typing") return route.fulfill({ json: { ok: true } });
    if (command.type !== "sync") return route.abort();
    if (command.readThrough === latest.id) sync.conversations[0].unread = 0;
    const history = command.conversationId === conversationId ? {
      hasMore: false,
      messages: [{ ...latest, conversationId, deleted: false, editedAt: null, files: [], reactions: [], reply: null }],
    } : undefined;
    return route.fulfill({ json: { ...sync, page: history } satisfies ChatSync });
  });
  await page.goto("/#castle/" + path);
  const header = page.locator("header.workspace-header");
  await expect(header).toBeVisible();
  const trigger = header.getByRole("button", { name: "Quick messages" });
  const dock = page.getByRole("complementary", { name: "Quick messages" });
  const history = dock.getByRole("log", { name: "Message history" });
  return { trigger, dock, history, requests };
}

test("header messages keep the workspace, conversation and draft through size changes", async ({ page }, info) => {
  const { trigger, dock, history } = await openWorkspace(page);
  const sidebar = page.locator("#workspace-navigation");
  await expect(sidebar.getByRole("button", { name: /^Messages/ })).toHaveCount(0);
  await expect(trigger).toHaveAccessibleDescription("1 unread message");
  await expect(trigger.locator("i")).toHaveText("1");
  await trigger.click();
  const chat = dock.getByRole("button", { name: /Open chat with/ });
  await expect(chat).toBeVisible();
  await page.screenshot({ path: info.outputPath("messages-dock.png"), animations: "disabled" });
  await chat.click();
  await expect(history).toContainText(body);
  const draft = dock.getByRole("textbox", { name: "Message", exact: true });
  await draft.fill("Thanks for checking");
  await dock.getByRole("button", { name: "Expand messages" }).click();
  await expect(draft).toHaveValue("Thanks for checking");
  await expect(page).toHaveURL(/#castle\/team$/);
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await page.screenshot({ path: info.outputPath("messages-expanded.png"), animations: "disabled" });
  await dock.getByRole("button", { name: "Restore compact messages" }).click();
  await dock.getByRole("button", { name: "Minimize messages" }).click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await dock.getByRole("button", { name: "Restore messages" }).click();
  await expect(draft).toHaveValue("Thanks for checking");
  await dock.getByRole("button", { name: "Close quick messages" }).click();
  await expect(dock).toBeHidden();
  await expect(page.getByRole("heading", { name: "Team Directory" })).toBeVisible();
  await expect(page).toHaveURL(/#castle\/team$/);
});

test("the unread notification opens the chat without leaving the current page", async ({ page }) => {
  const { history, trigger } = await openWorkspace(page);
  await expect(trigger).toHaveAccessibleDescription("1 unread message");
  await page.getByRole("button", { name: /^Open notifications/ }).click();
  await page.getByRole("button", { name: "1 unread message", exact: true }).click();
  await expect(history).toContainText(body);
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page).toHaveURL(/#castle\/team$/);
});

test("the mobile meeting picker can select a group and cancel without calling anyone", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const { trigger, dock, requests } = await openWorkspace(page);
  await trigger.click();
  await dock.getByRole("button", { name: "New meeting" }).click();
  const picker = page.getByRole("dialog", { name: "New meeting" });
  const start = picker.getByRole("button", { name: "Start meeting" });
  await expect(picker.getByRole("button", { name: "Voice" })).toHaveAttribute("aria-pressed", "true");
  await expect(picker).not.toContainText(/one-time meeting|Only registered members/);
  await expect(start).toBeDisabled();
  await picker.getByLabel("Meeting name").fill("Weekly review");
  const teammates = createSeed().employees.slice(1, 5);
  for (const person of teammates) {
    await picker.getByRole("button", { name: person.name, exact: true }).click();
  }
  await expect(picker).toContainText("5 people including you");
  await expect(start).toBeEnabled();
  await expect(start).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: info.outputPath("meeting-mobile.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(dock).toBeVisible();
  expect(requests).not.toContain("start");
});

test("mobile navigation omits Messages and the top-right launcher opens the dock", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { trigger, dock } = await openWorkspace(page);
  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("button", { name: /^Messages/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await trigger.click();
  await expect(dock.getByRole("button", { name: /Open chat with/ })).toBeVisible();
  await expect(dock).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: info.outputPath("messages-mobile.png"), animations: "disabled" });
  await expect(page).toHaveURL(/#castle\/team$/);
});

for (const path of ["messages", "messages/" + conversationId]) {
  test("legacy " + path + " opens over Overview", async ({ page }) => {
    const { trigger, dock, history } = await openWorkspace(page, path);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    if (path === "messages") await expect(dock.getByRole("button", { name: /Open chat with/ })).toBeVisible();
    else await expect(history).toContainText(body);
    await expect(page).toHaveURL(/#castle\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
  });
}

test("a Messages denial also blocks old conversation links and sync", async ({ page }) => {
  const { trigger, dock, requests } = await openWorkspace(page, "messages/" + conversationId, true);
  await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
  await expect(trigger).toHaveCount(0);
  await expect(dock).toHaveCount(0);
  expect(requests).toEqual([]);
});
