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

test("on mobile, missing AI configuration preserves the question without inventing a reply", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const { trigger, panel, draft, log } = await openTeam(page);
  const message = "AI is not configured for this workspace.";
  await page.route("**/api/ai", route => route.fulfill({
    status: 503, json: { error: { code: "AI_NOT_CONFIGURED", message } },
  }));
  await trigger.click();
  const prompt = "Show overdue tasks";
  await draft.fill(prompt);
  await draft.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText(message);
  await expect(draft).toHaveValue(prompt);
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
});
