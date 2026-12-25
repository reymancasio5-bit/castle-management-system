import { test, expect } from "@playwright/test";
import { openProfileMenu, profileButton } from "./profile-menu";
import { createSeed } from "../src/lib/seed";

test("signed-in admins can manage pending invitations from their profile without extra guides", async ({ page }) => {
  const workspace = createSeed();
  workspace.invitations.push({ id: "invite1", email: "alex@example.test", name: "Alex Rivera",
    role: "Employee", createdAt: new Date().toISOString(), status: "Pending" });
  await page.route("**/api/**", route => new URL(route.request().url()).pathname === "/api/workspace"
    ? route.fulfill({ json: { mode: "api", localAuth: true, workspace } }) : route.abort());
  await page.goto("/#castle/dashboard");
  const menu = await openProfileMenu(page);
  await menu.getByRole("button", { name: "User Access" }).click();
  await page.getByRole("link", { name: "Pending Invitations", exact: true }).click();
  await expect(page.getByRole("button", { name: "Copy Invitation Link" })).toBeVisible();
  await expect(page.getByText(/Links work once/)).toHaveCount(0);
  for (const role of ["Employee", "Manager"]) {
    await page.getByLabel("Access Type").selectOption(role);
    await expect(page.getByText(/Full access to/)).toHaveCount(0);
  }
});

for (const role of ["Employee", "Manager"]) {
  test(`admin invites a ${role} and the recipient gets the assigned workspace`, async ({ page, context }) => {
    await page.goto("/");
    await expect(page.getByRole("navigation").getByRole("button").first()).toHaveText("Overview");
    await page.getByRole("button", { name: "Invite A User" }).click();
    await page.getByLabel("Full Name").fill("Alex Rivera");
    await page.getByLabel("Email Address").fill("alex@example.test");
    await page.getByLabel("Access Type").selectOption(role);
    await page.getByLabel("Initial Project").selectOption("p1");
    await page.getByRole("button", { name: "Create Invitation" }).click();
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: "Open Demo Invitation" }).click();
    const member = await opened;
    await member.getByRole("button", { name: "Accept Invitation" }).click();
    await expect(profileButton(member)).toHaveAttribute("title", /Alex Rivera/);
    await expect(page.locator(".invite-row")).toContainText("Accepted");
    await member.reload();
    const menu = await openProfileMenu(member);
    await expect(menu.locator(".profile-heading")).toContainText("Alex Rivera");
    await expect(menu.getByLabel("Demo Role")).toHaveCount(0);
    await expect(menu.getByRole("button", { name: "User Access", exact: true })).toHaveCount(0);
    await expect(menu.getByRole("button", { name: "Team", exact: true })).toHaveCount(role === "Manager" ? 1 : 0);
    await member.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(member.getByRole("button", {name:"Reports",exact:true})).toHaveCount(role === "Manager" ? 1 : 0);
    await member.goto("/#castle/access");
    await expect(member.getByRole("heading", {name: "Organization Overview"})).toBeVisible();
    await expect(member.getByRole("button", { name: "Invite A User" })).toHaveCount(0);
    await member.getByRole("navigation").getByRole("button", {name:"Projects",exact:true}).click();
    await expect(member.locator(".bd-item-name")).toHaveText(["Data Operations", "Listing Onboarding"]);
  });
}
