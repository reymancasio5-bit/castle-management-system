import { expect, test } from "@playwright/test";

test("Kanban and Calendar edits update the same imported CSV row after reload", async ({page}) => {
  const button = (name: string) => page.getByRole("button", {name, exact: true});
  await page.goto("/#castle/board");
  await button("Import").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Excel Or CSV File").setInputFiles({
    name: "Launches.csv", mimeType: "text/csv",
    buffer: Buffer.from("Group,Title,Status,Launch Date\nEast,花园,Ready,2027-04-12\nWest,Harbour,Published,"),
  });
  await expect(dialog.getByLabel("Map Status")).toHaveValue("new:label");
  await expect(dialog.getByLabel("Map Launch Date")).toHaveValue("new:date");
  await dialog.getByRole("button", {name: "Import Board"}).click();
  await button("Kanban").click();
  await button("Move 花园").click();
  await dialog.getByLabel("Move To").selectOption({label: "Published"});
  await dialog.getByRole("button", {name: "Move", exact: true}).click();
  await expect(page.getByRole("region", {name: "Published", exact: true})).toContainText("花园");

  await button("Calendar").click();
  await expect(page.getByLabel("Displayed Month")).toHaveValue("2027-04");
  await button("Reschedule 花园").click();
  await dialog.getByLabel("Date", {exact: true}).fill("2027-04-14");
  await dialog.getByRole("button", {name: "Save", exact: true}).click();
  await expect(page.getByRole("region", {name: "2027-04-14"})).toContainText("花园");
  await button("Main Table").click();
  await page.reload();
  const group = page.getByRole("table", {name: "East", exact: true});
  await expect(group.getByLabel("Status", {exact: true})).toHaveValue("Published");
  await expect(group.getByLabel("Launch Date", {exact: true})).toHaveValue("2027-04-14");
});
