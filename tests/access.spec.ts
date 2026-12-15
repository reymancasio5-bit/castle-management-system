import { test, expect } from "@playwright/test";

for (const role of ["Employee", "Manager"]) {
  test(`admin invites a ${role} and the recipient gets the assigned workspace`, async ({ page, context }) => {
    await page.goto("/");
    await expect(page.getByRole("navigation").getByRole("button").first()).toHaveText("Overview");
    await page.getByRole("button", { name: "Invite a user" }).click();
    await page.getByLabel("Full name").fill("Alex Rivera");
    await page.getByLabel("Email address").fill("alex@example.test");
    await page.getByLabel("Access type").selectOption(role);
    await page.getByLabel("Initial project").selectOption("p1");
    await page.getByRole("button", { name: "Create invitation" }).click();
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: "Open demo invitation" }).click();
    const member = await opened;
    await member.getByRole("button", { name: "Accept invitation" }).click();
    await expect(member.locator(".profile-heading")).toContainText("Alex Rivera");
    await expect(page.locator(".invite-row")).toContainText("Accepted");
    await member.reload();
    await expect(member.locator(".profile-heading")).toContainText("Alex Rivera");
    await expect(member.getByRole("button", {name:"Reports",exact:true})).toHaveCount(role === "Manager" ? 1 : 0);
    await expect(member.getByLabel("Demo role")).toHaveCount(0);
    await member.goto("/#castle/access");
    await expect(member.getByRole("heading", {name: role === "Manager" ? "Team overview" : "My overview"})).toBeVisible();
    await member.getByRole("button", {name:"Projects",exact:true}).click();
    await expect(member.locator(".bd-item-name")).toHaveCount(1);
    await expect(member.locator(".bd-item-name")).toContainText("Data Operations");
  });
}
