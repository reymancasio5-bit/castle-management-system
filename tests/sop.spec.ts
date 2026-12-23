import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { exampleDocx } from "./sop-fixture";
import { selectDemoRole } from "./profile-menu";

test("SOP reader turns pages in a PDF and stops at each end", async ({ page }) => {
  const pdf = await PDFDocument.create();
  for (const heading of ["Opening Checklist", "Closing Checklist"]) pdf.addPage().drawText(heading);
  await page.goto("/#castle/sop");
  await page.getByRole("button", { name: "Upload SOP" }).click();
  await page.getByLabel("Choose File").setInputFiles({
    name: "Checklists.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()),
  });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const previous = page.getByRole("button", { name: "Previous Page" });
  const next = page.getByRole("button", { name: "Next Page" });
  const reader = page.getByRole("region", { name: "PDF Page" });
  await expect(reader).toContainText("Opening Checklist");
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(reader).toContainText("Closing Checklist");
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(reader).toContainText("Opening Checklist");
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
  await control("Expand Reader").click();
  await control("Show Library").click();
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
  await expect(text).toContainText("Confirm the arrival time");
  await expect(control("Upload SOP")).toHaveCount(0);
  await expect(control("Delete SOP")).toHaveCount(0);
  await page.setViewportSize({width:390,height:840});
  await expect(page.getByRole("article")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
