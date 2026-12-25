import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function addGroup(page: Page, first: boolean, name: string) {
  const action = first ? "Create Group" : "Add New Group";
  await expect(button(page, action)).toHaveCount(1);
  await expect(page.locator(".bd-scroll").getByRole("button", { name: /^(Create Group|Add New Group)$/ })).toHaveCount(0);
  await page.locator(".bd-new").getByRole("button", { name: action, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Group Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Add Group", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(button(page, "Add New Group")).toHaveCount(1);
  await expect(button(page, "Create Group")).toHaveCount(0);
}

for (const [route, item] of [["work", "Task"], ["projects", "Project"]] as const) {
  test(item + " group creation moves to the toolbar and follows saved groups", async ({ page }, info) => {
    await page.goto("/#castle/" + route);
    await expect(button(page, "Create Group")).toBeVisible();
    await expect(button(page, "New " + item)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(route + "-first-group.png"), animations: "disabled" });
    await button(page, "Kanban").click();
    await addGroup(page, true, "Upcoming");
    await expect(button(page, "Main Table")).toHaveAttribute("aria-pressed", "true");
    await addGroup(page, false, "For review");
    await page.reload();
    await expect(button(page, "Add New Group")).toBeVisible();
    const table = page.getByRole("table", { name: "Upcoming " + item.toLowerCase() + "s", exact: true });
    await expect(table.getByRole("button", { name: "+ Add " + item })).toBeVisible();
    await page.screenshot({ path: info.outputPath(route + "-groups.png"), animations: "disabled" });
    page.on("dialog", dialog => dialog.accept());
    for (const name of ["Upcoming", "For review"]) {
      await button(page, name + " group menu").click();
      await button(page, "Remove Group").click();
    }
    await expect(button(page, "Create Group")).toBeVisible();
  });
}

test("Board uses the same group button after the last saved group is removed", async ({ page }, info) => {
  await page.goto("/#castle/board");
  await button(page, "New Board").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Board Name").fill("Operations");
  await dialog.getByRole("button", { name: "Create Board" }).click();
  await expect(button(page, "Add New Group")).toBeVisible();
  await button(page, "Settings for group New Group").click();
  await button(page, "Delete Group").click();
  await button(page, "Delete Group").click();
  await expect(dialog).toBeHidden();
  await page.getByRole("searchbox", { name: "Search items" }).fill("no match");
  await addGroup(page, true, "Reservations");
  await expect(page.getByRole("table", { name: "Reservations" })).toBeVisible();
  await addGroup(page, false, "Follow-up");
  await expect(page.getByRole("table", { name: "Follow-up" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("board-groups.png"), animations: "disabled" });
});
