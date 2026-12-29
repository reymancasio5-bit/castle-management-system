import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";

async function addColumn(page: Page, name: string) {
  await page.getByRole("button", { name: "Column Center", exact: true }).click();
  const center = page.getByRole("dialog", { name: "Column Center" });
  await center.getByRole("searchbox").fill(name);
  await center.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) })
    .getByRole("button", { name: "Add To Board" }).click();
  await expect(center).toHaveCount(0);
}

const pdf = { name: "Terms.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nTest\n%%EOF") };
const binary = { name: "项目材料.zip", mimeType: "application/zip", buffer: Buffer.from([80,75,3,4,255,0,9]) };
const sheet = "https://docs.google.com/spreadsheets/d/quarterly/edit#gid=87";

async function addLink(scope: Locator) {
  await scope.getByRole("button", { name: "Attach link" }).click();
  const input = scope.getByLabel("Document link");
  await input.fill("javascript:alert(1)");
  await scope.getByRole("button", { name: "Add link" }).click();
  await expect(scope.getByRole("alert")).toContainText("https://");
  await input.fill(sheet);
  await scope.getByLabel("Link name").fill("Quarterly totals");
  await input.press("Enter");
  await expect(scope.getByRole("link", { name: /Quarterly totals/ })).toHaveAttribute("href", sheet);
}

async function checkDownload(scope: Locator, file: typeof pdf) {
  const result = scope.page().waitForEvent("download");
  await scope.getByRole("button").filter({ hasText: file.name }).click();
  const download = await result;
  expect(download.suggestedFilename()).toBe(file.name);
  expect(await readFile(await download.path())).toEqual(file.buffer);
}

for (const [area, id] of [["work", "t1"], ["projects", "p1"]]) {
  test(area + " Doc saves notes, files and links together and discards canceled changes", async ({ page }, info) => {
    await page.goto("/#castle/" + area);
    await addColumn(page, "Doc");
    const row = page.locator('tr[data-row="' + id + '"]');
    const cell = row.getByRole("button", { name: "Doc", exact: true });
    const dialog = page.getByRole("dialog", { name: "Doc", exact: true });
    const notes = dialog.getByRole("textbox", { name: "Doc", exact: true });
    const save = dialog.getByRole("button", { name: "Save", exact: true });
    const picker = dialog.getByLabel("Attach files", { exact: true });
    await cell.click();
    await notes.fill("Original notes");
    await save.click();
    await cell.click();
    await picker.setInputFiles(Array.from({ length: 21 }, () => pdf));
    await expect(dialog.getByRole("alert")).toContainText("20 files");
    await picker.setInputFiles([pdf, binary]);
    await addLink(dialog);
    await expect(notes).toHaveValue("Original notes");
    await dialog.screenshot({ path: info.outputPath("doc-selection.png"), animations: "disabled" });
    await save.click();
    await expect(cell).toContainText("3");
    await page.reload();
    await cell.click();
    if (area === "work") {
      await page.setViewportSize({ width: 360, height: 740 });
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await expect(save).toBeInViewport({ ratio: 1 });
      await dialog.screenshot({ path: info.outputPath("doc-mobile.png"), animations: "disabled" });
    }
    await expect(notes).toHaveValue("Original notes");
    await checkDownload(dialog, pdf);
    await checkDownload(dialog, binary);
    await notes.fill("Discard me");
    await dialog.getByRole("button", { name: "Remove Terms.pdf" }).click();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await cell.click();
    await expect(notes).toHaveValue("Original notes");
    await expect(dialog.getByRole("link", { name: /Quarterly totals/ })).toHaveAttribute("href", sheet);
    await dialog.getByRole("button", { name: "Remove Terms.pdf" }).click();
    await notes.fill("");
    await save.click();
    await expect(cell).toContainText("2");
    await row.getByRole("button", { name: /^Updates for / }).click();
    const panel = page.getByRole("dialog");
    await panel.getByRole("button", { name: "Files", exact: true }).click();
    await expect(panel.getByText(pdf.name)).toHaveCount(0);
    await expect(panel.getByRole("link", { name: /Quarterly totals/ })).toHaveAttribute("href", sheet);
    await checkDownload(panel, binary);
  });
}

test("Files columns retain binary files alongside links and allow independent removals", async ({page}) => {
  await page.goto("/#castle/work");
  await addColumn(page, "Files");
  const cell = page.locator('tr[data-row="t1"]').getByRole("button", { name: "Files", exact: true });
  await cell.click();
  const dialog = page.getByRole("dialog", { name: "Files" });
  await dialog.getByLabel("Attach files").setInputFiles(binary);
  await expect(dialog.getByText(binary.name)).toBeVisible();
  await addLink(dialog);
  await page.reload();
  await cell.click();
  await dialog.getByRole("button", { name: "Remove Quarterly totals" }).click();
  await expect(dialog.getByRole("link")).toHaveCount(0);
  await checkDownload(dialog, binary);
});

test("share files and a link from the Files tab on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 750 });
  await page.goto("/#castle/work/updates/t1");
  const panel = page.getByRole("dialog");
  await panel.getByRole("button", { name: "Files", exact: true }).click();
  const field = panel.getByRole("group", { name: "Attachments", exact: true });
  await field.getByLabel("Attach files", { exact: true }).setInputFiles(pdf);
  await addLink(field);
  await panel.getByRole("button", { name: "Share in updates" }).click();
  await checkDownload(panel, pdf);
  await page.reload();
  const post = panel.getByRole("article").filter({ hasText: pdf.name });
  await expect(post.getByRole("link", { name: /Quarterly totals/ })).toHaveAttribute("href", sheet);
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("standalone Board item attachments survive edits and appear in Files", async ({page}) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await page.goto("/#castle/board");
  await button("New Board").click();
  await dialog.getByLabel("Board Name").fill("Documents");
  await dialog.getByRole("button", { name: "Create Board", exact: true }).click();
  await button("New Options").click();
  await button("New Item").click();
  await dialog.getByLabel("Item Name").fill("Quarterly review");
  await dialog.getByLabel("Attach files", { exact: true }).setInputFiles(pdf);
  await addLink(dialog);
  await dialog.getByRole("button", { name: "Add Item", exact: true }).click();
  await expect(button("Quarterly review")).toBeVisible();
  await page.reload();
  await button("Quarterly review").click();
  await checkDownload(dialog, pdf);
  await button("Remove Quarterly totals").click();
  await dialog.getByRole("button", { name: "Save Changes", exact: true }).click();
  await button("Updates for Quarterly review").click();
  await dialog.getByRole("button", { name: "Files", exact: true }).click();
  await dialog.getByLabel("Filter Files").selectOption("Board");
  await expect(dialog.getByRole("link", { name: /Quarterly totals/ })).toHaveCount(0);
  await checkDownload(dialog, pdf);
});
