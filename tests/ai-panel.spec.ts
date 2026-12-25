import { expect, test, type Page } from "@playwright/test";
import { createSeed } from "../src/lib/seed";

async function openTeam(page: Page, workspace = createSeed()) {
  await page.route("**/api/**", route => {
    if (new URL(route.request().url()).pathname === "/api/workspace") {
      return route.fulfill({ json: { mode: "api", localAuth: true, workspace } });
    }
    return route.abort();
  });
  await page.goto("/#castle/team");
  await expect(page.getByRole("heading", { name: "Team Directory" })).toBeVisible();
  const header = page.locator("header.workspace-header");
  const trigger = header.getByRole("button", { name: "AI Assistant" });
  const panel = page.getByRole("dialog", { name: "AI Assistant" });
  const draft = panel.getByRole("textbox", { name: "Message to the assistant" });
  const log = panel.getByRole("log", { name: "Conversation" });
  return { header, trigger, panel, draft, log };
}

test("the header assistant displays server replies, carries history and clears the conversation", async ({ page }, info) => {
  const workspace = createSeed();
  const { header, trigger, panel, draft, log } = await openTeam(page, workspace);
  await expect(page.locator("#workspace-navigation").getByRole("button", { name: /Assistant/ })).toHaveCount(0);
  await expect(page.locator(".help-float")).toHaveCount(0);
  await expect(trigger).toBeVisible();
  const messages = header.getByRole("button", { name: "Quick messages" });
  await expect(messages).toBeVisible();
  expect((await trigger.boundingBox())!.x).toBeLessThan((await messages.boundingBox())!.x);

  const requests: unknown[] = [];
  const first = "Which task is due first?";
  const next = workspace.tasks[0];
  const due = new Date(next.dueDate).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
  const answer = `${next.title} is due first, on ${due}. Confirm the figures before submitting them for review.`;
  const second = "What should I check?";
  const followUp = "Compare the statement totals with the source records and flag discrepancies.";
  await page.route("**/api/ai", route => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    expect(request.headers()["x-castle-request"]).toBe("workspace");
    requests.push(request.postDataJSON());
    return route.fulfill({ json: { text: requests.length === 1 ? answer : followUp } });
  });
  await trigger.click();
  await expect(draft).toBeFocused();
  await expect(page).toHaveURL(/#castle\/team$/);
  await draft.fill(first);
  await panel.getByRole("button", { name: "Send message" }).click();
  await expect(log).toContainText(answer);
  await page.screenshot({ path: info.outputPath("assistant-panel.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(log).toContainText(answer);
  await draft.fill(second);
  await draft.press("Enter");
  await expect(log).toContainText(followUp);
  expect(requests).toEqual([
    { type: "chat", message: first, history: [] },
    { type: "chat", message: second, history: [{ role: "user", text: first }, { role: "assistant", text: answer }] },
  ]);
  await panel.getByRole("button", { name: "Clear conversation" }).click();
  await expect(log).toBeEmpty();
  await draft.fill(second);
  await draft.press("Enter");
  await expect(log).toContainText(followUp);
  expect(requests[2]).toEqual({ type: "chat", message: second, history: [] });
  await panel.getByRole("button", { name: "Close assistant" }).click();
  await expect(panel).toBeHidden();
  await trigger.click();
  await header.getByRole("button", { name: /^Open notifications/ }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible();
});

test("expanding preserves drafts and switching chats isolates their histories", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { trigger, panel, draft, log } = await openTeam(page);
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  const first = "What is due today?";
  const second = "Which projects are active?";
  const followUp = "What should I review first?";
  const answers = ["The monthly statement is due today.", "Two projects are active.", "Check the statement totals."];
  const requests: unknown[] = [];
  await page.route("**/api/ai", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { text: answers[requests.length - 1] } });
  });

  await trigger.click();
  await expect(draft).toBeFocused();
  await page.screenshot({ path: info.outputPath("assistant-welcome.png"), animations: "disabled" });
  const width = () => panel.evaluate(el => el.clientWidth);
  const docked = await width();
  await draft.fill(first);
  await button("Expand assistant").click();
  await expect.poll(width).toBeGreaterThan(docked);
  await expect(draft).toHaveValue(first);
  await draft.press("Enter");
  await expect(log).toContainText(answers[0]);
  await page.screenshot({ path: info.outputPath("assistant-expanded.png"), animations: "disabled" });
  await button("Restore assistant").click();
  await expect.poll(width).toBe(docked);
  await expect(log).toContainText(answers[0]);

  await button("Start new chat").click();
  await expect(log).toBeEmpty();
  await draft.fill(second);
  await draft.press("Enter");
  await expect(log).toContainText(answers[1]);
  await button("Chat history").click();
  await panel.getByRole("button", { name: first }).click();
  await expect(log).toContainText(answers[0]);
  await expect(log).not.toContainText(answers[1]);
  await draft.fill(followUp);
  await draft.press("Enter");
  await expect(log).toContainText(answers[2]);
  expect(requests).toEqual([
    { type: "chat", message: first, history: [] },
    { type: "chat", message: second, history: [] },
    { type: "chat", message: followUp, history: [{ role: "user", text: first }, { role: "assistant", text: answers[0] }] },
  ]);
});

test("the waiting status changes during a slow reply and disappears when it arrives", async ({ page }, info) => {
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  const { trigger, panel, draft, log } = await openTeam(page);
  const status = log.getByRole("status");
  const release = Promise.withResolvers<void>();
  await page.route("**/api/ai", async route => {
    await release.promise;
    await route.fulfill({ json: { text: "The monthly statement is due today." } });
  });
  await trigger.click();
  await draft.fill("What should I focus on today?");
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  try {
    await draft.press("Enter");
    await expect(status).toHaveText("Thinking");
    await expect(status).toBeInViewport();
    await panel.screenshot({ path: info.outputPath("assistant-thinking.png"), animations: "disabled" });
    await page.clock.runFor(4_000);
    await expect(status).toHaveText("Contemplating");
    await draft.press("Escape");
    await page.clock.runFor(8_000);
    await trigger.click();
    await expect(status).toHaveText("Still working on your reply");
  } finally { release.resolve(); }
  await page.clock.resume();
  await expect(log).toContainText("The monthly statement is due today.");
  await expect(status).toHaveCount(0);
});

test("stopping a response restores the draft and keeps late replies out of the chat", async ({ page }) => {
  const { trigger, panel, draft, log } = await openTeam(page);
  const prompt = "Summarize my projects.";
  const release = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  const requests: unknown[] = [];
  await page.route("**/api/ai", async route => {
    requests.push(route.request().postDataJSON());
    const first = requests.length === 1;
    if (first) await release.promise;
    await route.fulfill({ json: { text: first ? "Outdated reply" : "One project is active." } });
    if (first) delivered.resolve();
  });
  await trigger.click();
  await draft.fill(prompt);
  try {
    await draft.press("Enter");
    await expect.poll(() => requests.length).toBe(1);
    await expect(log.getByRole("status")).toBeVisible();
    const canceled = page.waitForEvent("requestfailed", request => request.url().endsWith("/api/ai"));
    await panel.getByRole("button", { name: "Stop response" }).click();
    await canceled;
    await expect(draft).toHaveValue(prompt);
    await expect(draft).toBeEditable();
    await expect(log.getByRole("status")).toHaveCount(0);
    await expect(log).toBeEmpty();
    await draft.press("Enter");
    await expect(log).toContainText("One project is active.");
  } finally { release.resolve(); }
  await delivered.promise;
  await expect(log).not.toContainText("Outdated reply");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  expect(requests).toEqual(Array(2).fill({ type: "chat", message: prompt, history: [] }));
});

test("Overview offers a dismissible quick prompt and suggestions wait for confirmation", async ({ page }, info) => {
  const { panel, trigger, draft, log } = await openTeam(page);
  const quick = page.getByRole("textbox", { name: "Ask Castle AI" });
  const requests: unknown[] = [];
  await page.route("**/api/ai", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { text: "No overdue tasks." } });
  });
  await expect(quick).toBeHidden();
  await page.goto("/#castle/dashboard");
  await expect(quick).toBeVisible();
  await page.screenshot({ path: info.outputPath("assistant-launcher.png"), animations: "disabled" });
  await quick.focus();
  await expect(page.getByText(/OpenAI receives/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("assistant-overview.png"), animations: "disabled" });
  const prompt = "Show overdue tasks";
  await page.getByRole("button", { name: prompt }).click();
  await expect(draft).toHaveValue(prompt);
  await expect(draft).toBeFocused();
  expect(requests).toHaveLength(0);
  await page.screenshot({ path: info.outputPath("assistant-docked.png"), animations: "disabled" });
  await panel.getByRole("button", { name: "Close assistant" }).click();
  await expect(quick).toHaveValue(prompt);
  await quick.press("Enter");
  await expect(log).toContainText("No overdue tasks.");
  expect(requests).toEqual([{ type: "chat", message: prompt, history: [] }]);
  await panel.getByRole("button", { name: "Close assistant" }).click();
  await page.getByRole("button", { name: "Hide quick prompt" }).click();
  await expect(quick).toBeHidden();
  await page.getByRole("button", { name: "Open Assistant", exact: true }).click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(log).toContainText("No overdue tasks.");
});

test("the dark mobile panel keeps controls in view and wraps long replies", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  const { trigger, panel, draft, log } = await openTeam(page);
  await page.route("**/api/ai", route => route.fulfill({ json: { text: "A".repeat(320) } }));
  await trigger.click();
  await expect(draft).toBeFocused();
  await expect(panel.getByRole("button", { name: "Show overdue tasks" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("assistant-dark-mobile.png"), animations: "disabled" });
  await panel.getByRole("button", { name: "Dismiss privacy notice" }).click();
  await expect(panel.getByText(/OpenAI receives/)).toBeHidden();
  await panel.getByRole("button", { name: "Privacy notice" }).click();
  await expect(panel.getByText(/OpenAI receives/)).toBeVisible();
  await draft.fill("List today's work");
  await draft.press("Enter");
  await expect(log).toContainText("A".repeat(320));
  expect(await log.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(panel.getByRole("button", { name: "Copy reply" })).toBeInViewport();
  await expect(draft).toBeInViewport();
});

test("on mobile, missing AI configuration preserves the question without inventing a reply", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const { trigger, panel, draft, log } = await openTeam(page);
  const message = "AI is not configured for this workspace.";
  await page.route("**/api/ai", route => route.fulfill({
    status: 503, json: { error: { code: "AI_NOT_CONFIGURED", message } },
  }));
  await trigger.click();
  await expect(panel.getByRole("button", { name: /Summarize this week/ })).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: info.outputPath("assistant-mobile-welcome.png"), animations: "disabled" });
  const prompt = "Show overdue tasks";
  await draft.fill(prompt);
  await draft.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText(message);
  await expect(draft).toHaveValue(prompt);
  await expect(log.getByRole("status")).toHaveCount(0);
  await expect(log).toBeEmpty();
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  await expect(draft).toBeInViewport();
  await page.screenshot({ path: info.outputPath("assistant-mobile.png"), animations: "disabled" });
});

test("an invalid OpenAI key keeps the user signed in and the question ready for retry", async ({ page }) => {
  const { trigger, panel, draft, log } = await openTeam(page);
  const message = "OpenAI rejected authentication. Ask an administrator to check the API key and project access.";
  let valid = false;
  await page.route("**/api/ai", route => route.fulfill(valid
    ? { json: { text: "The test succeeded." } }
    : { status: 502, json: { error: { code: "AI_AUTH_FAILED", message } } }));
  await trigger.click();
  await draft.fill("Test");
  await draft.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText(message);
  await expect(draft).toHaveValue("Test");
  await expect(log).toBeEmpty();
  valid = true;
  await draft.press("Enter");
  await expect(log).toContainText("The test succeeded.");
  await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("a team member without Assistant access has no chat launcher", async ({ page }) => {
  const workspace = createSeed();
  const manager = workspace.employees.find(person => person.role === "Manager")!;
  manager.pageAccess = { assistant: false };
  workspace.viewerId = manager.id;
  const { trigger, panel } = await openTeam(page, workspace);
  await expect(trigger).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await page.goto("/#castle/dashboard");
  await expect(page.getByRole("textbox", { name: "Ask Castle AI" })).toHaveCount(0);
});
