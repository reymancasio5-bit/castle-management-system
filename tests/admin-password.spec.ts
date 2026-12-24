import { expect, test, type Page } from "@playwright/test";
import { createSeed } from "../src/lib/seed";

async function openAccess(page: Page, localAuth = true) {
  const workspace = createSeed();
  workspace.employees[2].accessRevision = 7;
  workspace.employees[3].accessStatus = "deactivated";
  workspace.employees[4].role = "Administrator";
  workspace.employees[4].roleBeforeAdmin = "Employee";
  await page.route("**/api/**", route => {
    if (new URL(route.request().url()).pathname === "/api/workspace") {
      return route.fulfill({ json: { mode: localAuth ? "api" : "demo", workspace, localAuth } });
    }
    return route.abort();
  });
  await page.goto("/#castle/access");
  return page.getByRole("dialog");
}

test("an administrator can set a confirmed temporary password for an active member", async ({ page }) => {
  const dialog = await openAccess(page);
  const sent: unknown[] = [];
  await page.route("**/api/auth", route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  const open = dialog.getByRole("button", { name: /^Set Password/ });
  const password = dialog.getByLabel("New Password");
  const confirm = dialog.getByLabel("Confirm Password");
  const temporary = "Cobalt!2";
  await page.getByRole("button", { name: "Manage Joey" }).click();
  await open.click();
  await expect(dialog).toContainText("next sign-in");
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveAttribute("autocomplete", "new-password");
  await expect(dialog.getByText("Use 8–15 characters.", { exact: true })).toBeVisible();
  for (const field of [password, confirm]) {
    await expect(field).toHaveAttribute("minlength", "8");
    await expect(field).toHaveAttribute("maxlength", "15");
  }
  await password.fill(temporary.slice(0, 7));
  await confirm.fill(temporary.slice(0, 7));
  await confirm.press("Enter");
  await expect(password).toBeFocused();
  expect(sent).toHaveLength(0);
  await password.fill(temporary);
  await confirm.fill(temporary + "!");
  await confirm.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("do not match");
  expect(sent).toHaveLength(0);
  await dialog.getByLabel("Show passwords").check();
  await expect(password).toHaveAttribute("type", "text");
  await dialog.getByRole("button", { name: "Back" }).click();
  await open.click();
  await expect(password).toHaveValue("");
  await expect(password).toHaveAttribute("type", "password");
  await password.fill(temporary);
  await confirm.fill(temporary);
  await confirm.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Temporary password set for Joey.")).toBeVisible();
  expect(sent).toEqual([{ type: "setMemberPassword", employeeId: "e3", revision: 7, password: temporary }]);
  await expect(page.getByText(temporary)).toHaveCount(0);
});

test("a stale account cannot be reset from the open password form", async ({ page }) => {
  const dialog = await openAccess(page);
  const pending = Promise.withResolvers<void>();
  await page.route("**/api/auth", async route => {
    await pending.promise;
    await route.fulfill({
      status: 409, json: { error: { code: "STALE_ACCESS", message: "Access has changed." } },
    });
  });
  await page.getByRole("button", { name: "Manage Reyman Casio" }).click();
  await dialog.getByRole("button", { name: /^Set Password/ }).click();
  await dialog.getByLabel("New Password").fill("A test phrase 1");
  await dialog.getByLabel("Confirm Password").fill("A test phrase 1");
  const save = dialog.getByRole("button", { name: "Set Password", exact: true });
  await save.click();
  try {
    await expect(dialog.getByRole("button", { name: /Saving/ })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Back" })).toBeDisabled();
  } finally {
    pending.resolve();
  }
  await expect(dialog.getByRole("alert")).toHaveText("Access has changed.");
  await expect(save).toBeDisabled();
});

test("password administration is hidden for administrators and inactive users", async ({ page }) => {
  const dialog = await openAccess(page);
  const action = dialog.getByRole("button", { name: /^Set Password/ });
  await page.getByRole("button", { name: "Manage Dennis" }).click();
  await expect(dialog).toBeVisible();
  await expect(action).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Deactivated Users" }).click();
  await page.getByRole("button", { name: "Manage Ahl" }).click();
  await expect(dialog).toBeVisible();
  await expect(action).toHaveCount(0);
});

test("demo accounts have no password controls", async ({ page }) => {
  const dialog = await openAccess(page, false);
  await page.getByRole("button", { name: "Manage Joey" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Set Password/ })).toHaveCount(0);
});
