import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { exampleDocx } from "./sop-fixture";
import { selectDemoRole } from "./profile-menu";

test("SOP pages scroll continuously, fit the available height and keep the current page in full screen", async ({ page }) => {
  const pdf = await PDFDocument.create();
  for (const heading of ["Opening Checklist", "Closing Checklist"]) pdf.addPage().drawText(heading, { x: 42, y: 780 });
  await page.goto("/#castle/sop");
  await page.getByRole("button", { name: "Upload SOP" }).click();
  await page.getByLabel("Choose File").setInputFiles({
    name: "Checklists.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()),
  });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const previous = page.getByRole("button", { name: "Previous Page" });
  const next = page.getByRole("button", { name: "Next Page" });
  const reader = page.getByRole("region", { name: "PDF Page" });
  const controls = page.getByRole("group", { name: "PDF Controls" });
  await expect(reader).toContainText("Opening Checklist");
  await expect(reader.locator("canvas").first()).toBeInViewport({ ratio: .99 });
  expect(await reader.evaluate(el => Math.abs(el.getBoundingClientRect().bottom - innerHeight))).toBeLessThan(2);
  await expect(previous).toBeDisabled();
  await reader.evaluate(el => el.scrollTo(0, el.scrollHeight));
  await expect(reader).toContainText("Closing Checklist");
  await expect(controls).toContainText("2 / 2");
  await expect(next).toBeDisabled();
  await page.getByRole("button", { name: "Expand Reader" }).click();
  await expect.poll(() => reader.evaluate(el => document.fullscreenElement?.contains(el))).toBe(true);
  await expect(page.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete SOP" })).toHaveCount(0);
  await expect(controls.getByRole("button")).toHaveCount(3);
  await expect(controls).toContainText("2 / 2");
  await expect(reader.locator('[data-page="2"] canvas')).toBeInViewport({ ratio: .99 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Expand Reader" })).toBeVisible();
  await expect(controls).toContainText("2 / 2");
  await previous.click();
  await expect(controls).toContainText("1 / 2");
  await next.click();
  await expect(controls).toContainText("2 / 2");
});

test("mobile SOP reader fills the viewport when native fullscreen is unavailable", async ({ page }) => {
  await page.setViewportSize({width:390, height:840});
  await page.addInitScript(() => {
    Object.defineProperty(document, "fullscreenEnabled", { value: false });
    localStorage.setItem("castle-dark", "true");
  });
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Procedure", { x: 48, y: 780 });
  await page.goto("/#castle/sop");
  await page.getByRole("button", { name: "Upload SOP" }).click();
  await page.getByLabel("Choose File").setInputFiles({
    name: "Maintenance.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()),
  });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const reader = page.getByRole("region", { name: "PDF Page" });
  await expect(reader).toContainText("Procedure");
  await page.getByRole("button", {name:"Expand Reader"}).click();
  await expect.poll(() => reader.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 840 });
  await expect(page.getByRole("button",{ name: "Upload SOP" })).toBeHidden();
  await page.keyboard.press("Escape");
  await page.getByRole("button", {name:/Library \(1\)/}).click();
  await expect(page.getByRole("searchbox", { name:"Search Procedures" })).toBeVisible();
});

test("the SOP library converts bilingual Word files, reads PDFs and controls editing", async ({page}) => {
  test.setTimeout(100_000);
  const control = (name:string) => page.getByRole("button", {name, exact:true});
  const upload = async (name: string, buffer: Buffer) => {
    await control("Upload SOP").click();
    await page.getByLabel("Choose File").setInputFiles({name, buffer, mimeType:"application/octet-stream"});
    await page.getByRole("dialog").getByRole("button", {name:/^(Convert & Upload|Upload)$/}).click();
  };
  await page.goto("/#castle/sop");
  await expect(page.getByRole("heading",{name:"Standard Operating Procedures"})).toBeVisible({timeout:30000});
  await upload("Guest Check-In.docx",exampleDocx());
  await expect(page.getByRole("article").getByRole("heading")).toHaveText("Guest Check-In",{timeout:60000});
  const text = page.locator(".react-pdf__Page__textContent");
  await expect(text).toContainText("确认客人到达时间。",{timeout:20000});
  await expect(text).toContainText("Confirm the arrival time");
  await expect(text).toContainText("Confirm Keys");
  await control("Zoom In").click();
  await expect(page.getByText("125%")).toBeVisible();
  await control("Fit Width").click();
  await expect(control("Fit Page")).toBeVisible();
  await control("Expand Reader").click();
  await control("Exit Full Screen").click();
  const download = page.waitForEvent("download");
  await control("Download PDF").click();
  const pdf = await download;
  expect(pdf.suggestedFilename()).toBe("Guest Check-In.pdf");
  const contents = await readFile(await pdf.path());
  expect(contents.subarray(0,5).toString()).toBe("%PDF-");
  await upload("Welcome Guide.pdf", contents);
  await expect(page.getByRole("article").getByRole("heading")).toHaveText("Welcome Guide");
  const original = page.waitForEvent("download");
  await control("Download PDF").click();
  expect((await readFile(await (await original).path())).equals(contents)).toBe(true);
  await page.reload();
  await expect(text).toContainText("确认客人到达时间。",{timeout:15000});
  await page.getByRole("searchbox",{name:"Search Procedures"}).fill("Guest");
  await expect(page.getByRole("article").getByRole("heading")).toHaveText("Guest Check-In");
  await control("Delete SOP").click();
  await page.getByRole("dialog").getByRole("button",{name:"Delete",exact:true}).click();
  await control("Clear Search").click();
  await expect(page.getByRole("article").getByRole("heading")).toHaveText("Welcome Guide");
  await selectDemoRole(page,"Employee");
  await expect(page.getByRole("button", { name: "Open profile menu" })).toHaveAttribute("title", "Joey");
  await expect(text).toContainText("Confirm the arrival time");
  await expect(control("Upload SOP")).toBeEnabled();
  await expect(control("Delete SOP")).toBeEnabled();
  await page.setViewportSize({width:390,height:840});
  await expect(page.getByRole("article")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
