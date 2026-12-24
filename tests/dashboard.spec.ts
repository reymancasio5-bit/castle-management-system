import { expect, test } from "@playwright/test";
import { createSeed } from "../src/lib/seed";
import { dayOffset } from "../src/components/operations/metrics";

test("Employee Performance centers single and double initials inside each avatar", async ({ page }, info) => {
  const workspace = createSeed();
  // Seed IDs render portraits. Ordinary accounts use their initials.
  const member = workspace.employees[2];
  workspace.employees.unshift(
    { ...member, id: "member-j", name: "Jordan", initials: "J", email: "jordan@castle.example" },
    { ...member, id: "member-rc", name: "Robin Chan", initials: "RC", email: "robin@castle.example" },
  );
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.goto("/#castle/dashboard");
  const table = page.getByRole("table", { name: "Employee Performance" });
  for (const initials of ["J", "RC"]) {
    const avatar = table.getByText(initials, { exact: true });
    await expect(avatar).toBeVisible();
    const offset = await avatar.evaluate(async element => {
      await document.fonts.ready;
      const range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      const circle = element.getBoundingClientRect();
      return Math.abs(text.left + text.width / 2 - circle.left - circle.width / 2);
    });
    expect(offset).toBeLessThan(1);
  }
  await table.screenshot({ path: info.outputPath("employee-performance.png") });
});

test("overview uses local calendar days and opens the selected task group", async ({ page }, info) => {
  const workspace = createSeed();
  workspace.tasks[0].dueDate = dayOffset(0);
  workspace.tasks[1].dueDate = dayOffset(6);
  workspace.tasks[2].dueDate = dayOffset(7);
  await page.route("**/api/workspace", route => route.fulfill({ json: { mode: "demo", workspace } }));
  await page.goto("/#castle/dashboard");
  await expect(page.getByRole("heading", { name: "Organization Overview" })).toBeVisible();
  const agenda = page.getByRole("region", { name: "Upcoming Deadlines" });
  await expect(agenda).toContainText("Statement Task");
  await expect(agenda).toContainText("Listing Creation Task");
  await expect(agenda).not.toContainText("Cleaning Coordination Task");
  await page.screenshot({ path: info.outputPath("overview.png"), animations: "disabled" });
  await agenda.getByRole("group").getByRole("button").first().click();
  await expect(agenda).toContainText("Statement Task");
  await expect(agenda).not.toContainText("Listing Creation Task");
  await agenda.getByRole("button", { name: "Show All Days" }).click();
  await expect(agenda).toContainText("Listing Creation Task");
  await page.getByRole("region", { name: "Task Status" }).getByRole("button", { name: "To Do · 3 tasks" }).click();
  const drawer = page.getByRole("dialog", { name: "To Do" });
  await expect(drawer).toContainText("Cleaning Coordination Task");
  await drawer.getByRole("button", { name: /Statement Task/ }).click();
  await expect(page.getByRole("dialog", { name: "Statement Task" })).toBeVisible();
});

test("overview fits the mobile workspace in dark mode with reduced motion", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  await page.goto("/#castle/dashboard");
  await expect(page.getByRole("region", { name: "Task Status" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Upcoming Deadlines" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("overview-mobile.png"), animations: "disabled" });
  await page.getByRole("button", { name: "View Operations" }).click();
  await expect(page.getByRole("region", { name: "Property Operations" })).toBeFocused();
});
