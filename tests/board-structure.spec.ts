import { expect, test } from "@playwright/test";

test("CSV boards keep label changes, new columns and items from removed groups", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  const dialog = page.getByRole("dialog");
  const submit = async (name: string) => {
    await dialog.getByRole("button", { name, exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  await page.goto("/#castle/board");
  await button("Import").click();
  await dialog.getByLabel("Excel Or CSV File").setInputFiles({
    name: "Intake.csv", mimeType: "text/csv",
    buffer: Buffer.from("Group,Title,Status\nInbox,海边小屋,Pending\nInbox,Garden Suite,Listed"),
  });
  await expect(dialog.getByLabel("Map Group")).toHaveValue("@group");
  await expect(dialog.getByLabel("Map Status")).toHaveValue("new:label");
  await submit("Import Board");

  await button("Settings for column Status").click();
  await expect(dialog.getByLabel("Label 1", { exact: true })).toHaveValue("Pending");
  await dialog.getByLabel("Label 1", { exact: true }).fill("待上线");
  await dialog.getByLabel("Color 1", { exact: true }).fill("#539cf2");
  await dialog.getByRole("button", { name: "Add Label" }).click();
  await dialog.getByLabel("Label 3", { exact: true }).fill("On Hold");
  await dialog.getByRole("button", { name: "Move Label 3 Up" }).click();
  await submit("Save Changes");
  const firstStatus = page.getByLabel("Status", { exact: true }).first();
  await expect(firstStatus).toHaveValue("待上线");
  await expect(firstStatus).toHaveCSS("background-color", "rgb(83, 156, 242)");
  await expect(firstStatus.locator("option")).toHaveText(["", "待上线", "On Hold", "Listed"]);

  await button("Add Column").click();
  await dialog.getByLabel("Column Name").fill("Budget");
  await dialog.getByLabel("Column Type").selectOption("numbers");
  await dialog.getByLabel("Width (px)").fill("180");
  await submit("Add Column");
  await button("Settings for column Budget").click();
  await submit("Move Left");
  const table = page.getByRole("table", { name: "Inbox", exact: true });
  await expect(table.getByRole("columnheader").nth(2)).toContainText("Budget");
  const budget = table.getByLabel("Budget", { exact: true }).first();
  await budget.fill("175");
  await budget.blur();
  await expect(budget).toHaveAttribute("title", "175");
  await button("Add New Group").click();
  await dialog.getByLabel("Group Name").fill("Follow Up");
  await dialog.getByRole("button", { name: "Purple" }).click();
  await submit("Add Group");
  await button("Settings for group Inbox").click();
  await dialog.getByRole("button", { name: "Delete Group" }).click();
  await expect(dialog).toContainText("2 items will move to Ungrouped");
  await submit("Delete Group");
  await page.reload();
  await expect(button("Settings for group Follow Up")).toBeVisible();
  const ungrouped = page.getByRole("table", { name: "Ungrouped", exact: true });
  await expect(ungrouped).toContainText("海边小屋");
  await expect(ungrouped.getByLabel("Budget", { exact: true }).first()).toHaveValue("175");
  await expect(ungrouped.getByLabel("Status", { exact: true }).first()).toHaveValue("待上线");
});
