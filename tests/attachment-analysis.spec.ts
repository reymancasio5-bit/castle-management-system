import { expect, test, type Page, type Route } from "@playwright/test";
import { emptyListing } from "../src/lib/onboarding";
import { demoResults } from "../src/lib/onboarding-demo";
import { createSeed } from "../src/lib/seed";

const listingId = "cedar-house";
const fileId = "19e93df7-7b46-4617-8750-b025c31cd608";
const fileName = "房屋交接说明与入住前核查事项".repeat(5) + ".txt";
const requestBody = { type: "attachment", id: listingId, fileId };
const answer = "The owner confirms one parking space. Verify the unit number before publishing.";
const success = (route: Route) => route.fulfill({ json: { text: answer } });

async function openFiles(page: Page, options: {
  assistant?: boolean;
  respond?: (route: Route, attempt: number) => Promise<void>;
} = {}) {
  const workspace = createSeed();
  const specialist = workspace.employees.find(person => person.id === "e6")!;
  specialist.pageAccess = { assistant: options.assistant ?? true };
  workspace.viewerId = specialist.id;
  const createdAt = new Date().toISOString();
  const listing = {
    ...emptyListing(specialist.id), id: listingId, name: "Cedar House", address: "17 Cedar Lane",
    version: 1, archived: false, createdAt, updatedAt: createdAt,
  };
  const metadata = { size: 460, createdAt, actorId: specialist.id, actorName: specialist.name };
  const files = [
    { ...metadata, name: fileName, id: fileId },
    { ...metadata, name: "photos.zip", id: "721c9d8d-8ca3-4ac4-86c7-3c15f53e2d96" },
  ];
  const requests: unknown[] = [];
  const downloads: string[] = [];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (pathname === "/api/workspace") return route.fulfill({ json: { mode: "api", localAuth: true, workspace } });
    if (pathname === "/api/onboarding") {
      const body = request.postDataJSON();
      if (body.type === "list") return route.fulfill({ json: demoResults([listing], workspace.employees, body) });
      return route.fulfill({ json: { listing, files, more: false, events: [] } });
    }
    if (pathname === "/api/onboarding/files") downloads.push(request.url());
    if (pathname !== "/api/ai") return route.abort();
    if (request.postDataJSON().type === "listing") return route.fulfill({ json: { text: "Check the signed agreement." } });
    expect(request.method()).toBe("POST");
    expect(search).toBe("");
    expect(request.headers()["x-castle-request"]).toBe("workspace");
    requests.push(request.postDataJSON());
    return (options.respond ?? success)(route, requests.length);
  });

  await page.goto("/#castle/onboarding");
  await page.getByRole("button", { name: "Open Cedar House", exact: true }).click();
  const panel = page.getByRole("dialog", { name: listing.name, exact: true });
  const filesTab = panel.getByRole("button", { name: "Files", exact: true });
  await filesTab.click();
  const rows = panel.getByRole("list", { name: "Listing files" }).getByRole("listitem");
  const file = rows.filter({ hasText: fileName });
  const zip = rows.filter({ hasText: "photos.zip" });
  const analyze = file.getByRole("button", { name: "Analyze with AI", exact: true });
  const analysis = file.getByRole("region", { name: "AI Analysis" });
  await expect(file).toBeVisible();
  expect(requests).toEqual([]);
  return { requests, downloads, panel, file, zip, analyze, analysis, filesTab, listing, workspace };
}

test("analysis sends only the selected file reference and displays the response beside that file", async ({ page }, info) => {
  const response = Promise.withResolvers<void>();
  const { requests, downloads, file, zip, analyze, analysis } = await openFiles(page, {
    respond: async route => {
      await response.promise;
      await success(route);
    },
  });
  await expect(zip.getByRole("button", { name: "Analyze with AI" })).toHaveCount(0);
  await expect(zip).toContainText("AI cannot analyze this file type.");
  await expect(zip.getByRole("button", { name: "Download photos.zip" })).toBeEnabled();
  await expect(analyze).toHaveAccessibleDescription(/selected file to OpenAI/i);
  try {
    await analyze.click();
    await expect(analysis).toContainText("Analyzing file…");
    await expect(analysis.getByRole("button", { name: "Cancel analysis" })).toBeVisible();
  } finally { response.resolve(); }
  await expect(analysis.getByText(answer)).toBeVisible();
  await expect(zip).not.toContainText(answer);
  expect(requests).toEqual([requestBody]);
  expect(downloads).toEqual([]);
  await page.screenshot({ path: info.outputPath("attachment-analysis.png"), animations: "disabled" });
  await analysis.getByRole("button", { name: "Dismiss analysis" }).click();
  await expect(analysis).toHaveCount(0);
  await file.getByRole("button", { name: "Show analysis" }).click();
  await expect(analysis.getByText(answer)).toBeVisible();
  expect(requests).toEqual([requestBody]);
});

test("file analysis survives listing edits and reloads until Generate succeeds", async ({ page }) => {
  const updated = "Confirm the parking space number with the owner.";
  const { requests, analyze, analysis, filesTab, listing } = await openFiles(page, {
    respond: (route, attempt) => {
      if (attempt === 1) return success(route);
      if (attempt === 2) return route.fulfill({ json: { text: updated } });
      return route.fulfill({ status: 503, json: { error: { code: "AI_UNAVAILABLE", message: "Try again later." } } });
    },
  });
  const generate = analysis.getByRole("button", { name: "Generate", exact: true });
  await analyze.click();
  await expect(analysis.getByText(answer)).toBeVisible();
  listing.version++;
  await page.reload();
  await filesTab.click();
  await expect(analysis.getByText(answer)).toBeVisible();
  expect(requests).toEqual([requestBody]);

  await generate.click();
  await expect(analysis.getByText(updated)).toBeVisible();
  await expect(analysis).not.toContainText(answer);
  await page.reload();
  await filesTab.click();
  await expect(analysis.getByText(updated)).toBeVisible();
  expect(requests).toEqual([requestBody, requestBody]);

  await generate.click();
  await expect(analysis.getByRole("alert")).toContainText("Try again later.");
  await expect(analysis.getByText(updated)).toBeVisible();
  await page.reload();
  await filesTab.click();
  await expect(analysis.getByText(updated)).toBeVisible();
  await expect(analysis.getByRole("alert")).toHaveCount(0);
  expect(requests).toHaveLength(3);
});

test("blocked browser storage still allows analysis and warns that it could not be saved", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Storage blocked", "SecurityError"); } });
  });
  const { analyze, analysis, requests } = await openFiles(page);
  await analyze.click();
  await expect(analysis.getByText(answer)).toBeVisible();
  await expect(analysis).toContainText("Couldn’t save this analysis");
  expect(requests).toEqual([requestBody]);
});

test("a second specialist using the same browser cannot see the first specialist's saved analysis", async ({ page }) => {
  const { analyze, analysis, filesTab, workspace, requests } = await openFiles(page);
  await analyze.click();
  await expect(analysis.getByText(answer)).toBeVisible();
  workspace.viewerId = "e7";
  await page.reload();
  await filesTab.click();
  await expect(analyze).toBeVisible();
  await expect(analysis).toHaveCount(0);
  expect(requests).toEqual([requestBody]);
});

test("a failed analysis can be retried on a narrow screen with a long Chinese file name", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 710 });
  const message = "The file could not be analyzed. Please try again.";
  const { requests, downloads, panel, file, analyze, analysis } = await openFiles(page, {
    respond: (route, attempt) => attempt === 1
      ? route.fulfill({ status: 503, json: { error: { code: "AI_UNAVAILABLE", message } } })
      : success(route),
  });
  await analyze.click();
  await expect(analysis.getByRole("alert")).toHaveText(message);
  await expect(analysis).not.toContainText(answer);
  await analysis.getByRole("button", { name: "Retry analysis" }).click();
  await expect(analysis.getByText(answer)).toBeVisible();
  await expect(analysis.getByRole("alert")).toHaveCount(0);
  expect(requests).toEqual([requestBody, requestBody]);
  expect(downloads).toEqual([]);
  await analysis.scrollIntoViewIfNeeded();
  await expect(analysis).toBeInViewport({ ratio: 0.99 });
  for (const element of [panel, file, analysis]) {
    expect(await element.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("attachment-analysis-mobile.png"), animations: "disabled" });
});

test("onboarding specialists without assistant access can still use their files", async ({ page }) => {
  const { panel, file, requests } = await openFiles(page, { assistant: false });
  await expect(file.getByRole("button", { name: "Download " + fileName })).toBeEnabled();
  await expect(panel.getByRole("button", { name: "Analyze with AI" })).toHaveCount(0);
  await expect(panel).not.toContainText("OpenAI");
  await expect(panel).not.toContainText("AI Analysis");
  expect(requests).toEqual([]);
});

test("canceling a file analysis prevents a late reply from replacing the next result", async ({ page }) => {
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const { requests, analyze, analysis } = await openFiles(page, {
    respond: async (route, attempt) => {
      if (attempt > 1) return success(route);
      started.resolve();
      await release.promise;
      await route.fulfill({ json: { text: "Outdated result" } });
    },
  });
  try {
    await analyze.click();
    await started.promise;
    const canceled = page.waitForEvent("requestfailed", req => req.url().endsWith("/api/ai") &&
      req.postDataJSON().type === "attachment");
    await analysis.getByRole("button", { name: "Cancel analysis" }).click();
    await canceled;
    await expect(analysis).toHaveCount(0);
    await analyze.click();
    await expect(analysis.getByText(answer)).toBeVisible();
  } finally { release.resolve(); }
  expect(requests).toEqual([requestBody, requestBody]);
  await expect(analysis).not.toContainText("Outdated result");
});
