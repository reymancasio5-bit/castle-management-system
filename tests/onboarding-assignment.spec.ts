import { expect, test } from "@playwright/test";
import { emptyListing } from "../src/lib/onboarding";
import { demoResults } from "../src/lib/onboarding-demo";
import { createSeed } from "../src/lib/seed";

test("an imported listing stays unassigned through edits until a specialist is selected", async ({ page }, info) => {
  const workspace = createSeed();
  const createdAt = new Date().toISOString();
  const listing = {
    ...emptyListing(""), id: "imported-house", name: "Garden House", address: "17 Garden Road",
    version: 1, archived: false, createdAt, updatedAt: createdAt,
  };
  const assignments: string[] = [];
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/workspace") return route.fulfill({ json: { mode: "api", localAuth: true, workspace } });
    if (path === "/api/ai") return route.fulfill({ json: { text: "Confirm the owner contact." } });
    if (path !== "/api/onboarding") return route.abort();
    const body = route.request().postDataJSON();
    if (body.type === "list") return route.fulfill({ json: demoResults([listing], workspace.employees, body) });
    if (body.type === "update") {
      assignments.push(body.input.assigneeId);
      Object.assign(listing, body.input);
      listing.version++;
    }
    return route.fulfill({ json: { listing, events: [], more: false, files: [] } });
  });

  await page.goto("/#castle/onboarding");
  const open = page.getByRole("button", { name: "Open " + listing.name, exact: true });
  const cells = page.getByRole("row").filter({ has: open }).getByRole("cell");
  await expect(cells.nth(2)).toHaveAccessibleName("—");
  const cell = cells.nth(3);
  await expect(cell).toBeEmpty();
  await expect(cell).toHaveAccessibleName("Unassigned specialist");
  await page.screenshot({ path: info.outputPath("unassigned-listing.png"), animations: "disabled" });
  await page.getByRole("button", { name: "Pipeline", exact: true }).click();
  const card = page.getByRole("region", { name: "Listing pipeline" }).getByRole("button", { name: "Open " + listing.name });
  await expect(card).toHaveAttribute("aria-description", "Unassigned specialist");
  await expect(card).not.toContainText("Unassigned");
  await expect(card.locator("b, .lucide-user-round")).toHaveCount(0);

  await card.click();
  const detail = page.getByRole("dialog", { name: listing.name, exact: true });
  const specialist = detail.getByRole("combobox", { name: "Assigned to" });
  await expect(specialist).toHaveValue("");
  await expect(specialist.locator("option:checked")).toHaveText("Choose a specialist");
  await detail.getByRole("button", { name: "Edit listing" }).click();
  const editor = page.getByRole("dialog", { name: "Edit Listing" });
  await expect(editor.getByRole("combobox", { name: "Assigned to" })).toHaveValue("");
  await editor.getByLabel("Notes", { exact: true }).fill("Use the garden entrance.");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await expect(detail).toContainText("Use the garden entrance.");
  await expect(specialist).toHaveValue("");
  expect(assignments).toEqual([""]);

  await specialist.selectOption({ label: "Julia" });
  await expect(detail).toHaveAttribute("aria-busy", "false");
  await expect(specialist).toHaveValue("e7");
  expect(assignments).toEqual(["", "e7"]);
  await detail.getByRole("button", { name: "Close dialog" }).click();
  await expect(card).toContainText("Julia");
  await page.getByRole("button", { name: "Listings", exact: true }).click();
  await expect(cell).toContainText("Julia");
  await page.reload();
  await expect(cell).toContainText("Julia");
});
