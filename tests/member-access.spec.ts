import { expect, test } from "@playwright/test";

test("a second administrator must be confirmed and the original administrator can reverse the promotion", async ({ page }) => {
  await page.goto("/#castle/access");
  const manage = page.getByRole("button", { name: "Manage Reyman Casio", exact: true });
  const dialog = page.getByRole("dialog");
  await manage.click();
  await dialog.getByRole("button", { name: /^Make Administrator/ }).click();
  const submit = dialog.getByRole("button", { name: "Make Administrator", exact: true });
  await expect(submit).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: /^Make Administrator/ }).click();
  await expect(submit).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("listitem").filter({ has: manage })).toContainText("Administrator");
  await page.reload();
  for (const name of ["Arfey Li", "Reyman Casio"]) {
    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row).toContainText("Administrator");
    await expect(row).toContainText("All Pages");
  }
  await expect(page.getByRole("listitem").filter({ hasText: "Arfey Li" })).toContainText("Protected");
  await manage.click();
  await dialog.getByRole("button", { name: /^Remove Admin Access/ }).click();
  const revoke = dialog.getByRole("button", { name: "Remove Admin Access", exact: true });
  await expect(revoke).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await revoke.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("listitem").filter({ has: manage })).toContainText("Manager");
  await page.getByRole("link", { name: "Access History" }).click();
  await expect(page.getByRole("region", { name: "Access changes" })).toContainText("Manager → Administrator");
  await expect(page.getByRole("region", { name: "Access changes" })).toContainText("Administrator → Manager");
});

test("admin changes role, pauses access, restores and transfers work before permanent removal", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/#castle/access");
  const manage = page.getByRole("button", { name: "Manage Joey", exact: true });
  const row = page.getByRole("listitem").filter({ has: manage });
  const dialog = page.getByRole("dialog");
  const choose = async (label: string) => {
    await manage.click();
    await dialog.getByRole("button", { name: new RegExp("^" + label) }).click();
    await expect(dialog.getByRole("heading", { name: label })).toBeVisible();
    return dialog.getByRole("button", { name: label, exact: true });
  };
  await expect(manage).toBeVisible();
  await expect(page.getByText("Protected", {exact: true})).toBeVisible();
  await page.screenshot({path:info.outputPath("access-desktop.png"), animations:"disabled"});
  await (await choose("Change Role")).click();
  await expect(row).toContainText("Manager");
  const pause = await choose("Deactivate User");
  await expect(dialog.getByLabel("Reassign Open Work To")).toHaveValue("");
  await pause.click();
  await expect(manage).toHaveCount(0);
  await page.getByRole("link", { name: "Deactivated Users" }).click();
  await (await choose("Reactivate User")).click();
  await expect(manage).toHaveCount(0);
  await page.getByRole("link", { name: "Active Users", exact: true }).click();
  await manage.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const remove = await choose("Remove User");
  await expect(remove).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await expect(remove).toBeDisabled();
  await dialog.getByLabel("Reassign Open Work To").selectOption("e1");
  await expect(remove).toBeEnabled();
  await page.screenshot({path:info.outputPath("access-confirm.png"), animations:"disabled"});
  await remove.click();
  // The modal hides the user list from screen readers even before the save finishes.
  await expect(dialog).toBeHidden();
  await expect(manage).toHaveCount(0);
  await page.reload();
  await page.getByRole("link", { name: "Access History" }).click();
  const history = page.getByRole("region", { name: "Access changes" });
  await expect(history).toContainText("Removed");
  await expect(history).toContainText("Work reassigned");
  await expect(history).toContainText("1 task · 0 projects · 0 listings");
  await expect(history).toContainText("Reactivated");
  await expect(history).toContainText("Deactivated");
  await expect(history).toContainText("Role changed");
  await page.getByRole("link", { name: "Deactivated Users" }).click();
  await expect(manage).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("narrow layouts, listing recipients and access history", async ({ page }, info) => {
  await page.goto("/#castle/access");
  const manage = page.getByRole("button", { name: "Manage Echo" });
  await expect(manage).toBeVisible();
  for (const width of [1280, 1150, 1050, 960, 750, 600, 320, 390]) {
    await page.setViewportSize({width, height:840});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.screenshot({path:info.outputPath("access-mobile.png"), animations:"disabled"});
  await manage.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", {name:/^Reassign Work/}).click();
  const to = dialog.getByLabel("Reassign Open Work To");
  await expect(to.locator("option")).toHaveCount(3);
  await expect(to).not.toContainText("Joey");
  await expect(to).toContainText("Julia");
  await to.selectOption("e7");
  await page.screenshot({path:info.outputPath("access-transfer.png"), animations:"disabled"});
  await dialog.getByRole("button", {name:"Reassign Work",exact:true}).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("link", { name:"Access History" }).click();
  await expect(page.getByRole("region", {name:"Access changes"})).toContainText("Julia");
  await page.evaluate(() => localStorage.setItem("castle-dark", "true"));
  await page.reload();
  await expect(page.getByRole("region", {name:"Access changes"})).toContainText("Work reassigned");
  await page.screenshot({path:info.outputPath("access-dark.png"), animations:"disabled"});
});
