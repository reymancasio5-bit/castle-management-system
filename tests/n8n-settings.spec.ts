import { expect, test, type Page } from "@playwright/test";
import { createSeed } from "../src/lib/seed";
import type { N8nSettings } from "../src/lib/n8n";

async function integrations(page: Page, options: { employee?: boolean; demo?: boolean; stale?: boolean } = {}) {
  const workspace = createSeed();
  if (options.employee) workspace.viewerId = "e7";
  const settings: N8nSettings = {
    configured: !!options.stale, assigneeId: options.stale ? "removed" : "", lastReceivedAt: null,
    people: [{ id: "e7", name: "Julia" }, { id: "e6", name: "Echo" }],
  };
  const commands: unknown[] = [];
  let reads = 0;
  await page.route("**/api/**", route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/api/workspace") {
      return route.fulfill({ json: { mode: options.demo ? "demo" : "api", localAuth: !options.demo, workspace } });
    }
    if (path !== "/api/integrations/n8n") return route.abort();
    if (req.method() === "GET") {
      reads++;
      return route.fulfill({ json: settings });
    }
    expect(req.method()).toBe("POST");
    expect(req.headers()["x-castle-request"]).toBe("workspace");
    const command = req.postDataJSON();
    commands.push(command);
    settings.configured = command.type !== "disconnect";
    settings.assigneeId = command.assigneeId ?? "";
    if (!settings.configured) settings.lastReceivedAt = null;
    const issued = command.type === "connect" || command.type === "rotate";
    return route.fulfill({ json: { ...settings, key: issued ? "fixture-" + command.type : undefined } });
  });
  await page.goto("/#castle/settings/integrations");
  await expect(page.getByRole("heading", { name: "n8n", exact: true })).toBeVisible();
  const panel = page.getByRole("region", { name: "n8n" });
  const specialist = panel.getByRole("combobox", { name: /Onboarding specialist/ });
  const key = panel.getByLabel("Webhook key", { exact: true });
  return { panel, specialist, key, settings, commands, reads: () => reads };
}

test("administrators can connect Airtable intake, change its specialist and manage the n8n key", async ({ page }, info) => {
  const { panel, specialist, key, settings, commands } = await integrations(page);
  const create = panel.getByRole("button", { name: "Create webhook key" });
  await expect(create).toBeDisabled();
  await expect(panel.getByLabel("Webhook URL", { exact: true })).toHaveValue(new URL("/api/webhooks/airtable", page.url()).href);
  await expect(panel.getByRole("link", { name: "Download workflow" })).toHaveAttribute("href", "/integrations/airtable-intake.n8n.json");
  await specialist.selectOption("e7");
  await page.screenshot({ path: info.outputPath("n8n-setup.png"), animations: "disabled" });
  await create.click();
  await expect(key).toHaveValue("fixture-connect");
  await expect(panel).toContainText("X-Castle-Webhook-Key");
  await expect(panel).toContainText("Awaiting first listing");
  await panel.getByRole("button", { name: "Dismiss key" }).click();
  await expect(key).toHaveCount(0);

  settings.lastReceivedAt = "2026-12-21T15:00:00.000Z";
  await panel.getByRole("button", { name: "Refresh status" }).click();
  await expect(panel.getByText("Connected", { exact: true })).toBeVisible();
  await expect(panel.locator("time")).toHaveAttribute("datetime", settings.lastReceivedAt);
  await specialist.selectOption("e6");
  await panel.getByRole("button", { name: "Save specialist" }).click();
  await expect(panel.getByRole("button", { name: "Save specialist" })).toHaveCount(0);
  await expect(key).toHaveCount(0);

  const dialog = page.getByRole("dialog");
  const rotate = panel.getByRole("button", { name: "Rotate key" });
  await rotate.click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(commands).toHaveLength(2);
  await rotate.click();
  await dialog.getByRole("button", { name: "Rotate key" }).click();
  await expect(key).toHaveValue("fixture-rotate");
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("fixture-");
  await page.reload();
  await expect(specialist).toHaveValue("e6");
  await expect(key).toHaveCount(0);
  await panel.getByRole("button", { name: "Disconnect" }).click();
  await dialog.getByRole("button", { name: "Disconnect" }).click();
  await expect(panel).toContainText("Not Connected");
  expect(commands).toEqual([
    { type: "connect", assigneeId: "e7" }, { type: "assign", assigneeId: "e6" },
    { type: "rotate", assigneeId: "e6" }, { type: "disconnect" },
  ]);
});

test("an unavailable specialist can be replaced on mobile", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 810 });
  const { panel, specialist } = await integrations(page, { stale: true });
  await expect(panel).toContainText("Needs specialist");
  await expect(panel.getByRole("button", { name: "Rotate key" })).toBeDisabled();
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("n8n-mobile.png"), animations: "disabled" });
  await specialist.selectOption("e6");
  await panel.getByRole("button", { name: "Save specialist" }).click();
  await expect(panel).toContainText("Awaiting first listing");
});

for (const options of [{ employee: true }, { demo: true }]) {
  test((options.employee ? "regular users" : "demo administrators") + " never request private integration settings", async ({ page }) => {
    const { panel, commands, reads } = await integrations(page, options);
    await expect(panel).toHaveCount(0);
    expect(reads()).toBe(0);
    expect(commands).toEqual([]);
  });
}
