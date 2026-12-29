import { expect, test, type Locator, type Page } from "@playwright/test";
import { emptyListing } from "../src/lib/onboarding";
import { demoResults } from "../src/lib/onboarding-demo";
import { checklist, milestones, phases } from "../src/lib/onboarding-plan";
import { createSeed } from "../src/lib/seed";

const route = "/#castle/onboarding";
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const intake = checklist.filter(step => step.phase === 0);
const firstStep = intake[0].label;

test("listing analysis survives reloads until the record changes and respects assistant access", async ({ page }, info) => {
  const workspace = createSeed();
  const createdAt = new Date().toISOString();
  const listing = {
    ...emptyListing(workspace.viewerId), name: "Grove House", address: "5 Grove Road", id: "grove",
    version: 1, archived: false, createdAt, updatedAt: createdAt,
  };
  const requests: unknown[] = [];
  const answer = "Confirm the signed agreement and schedule the first owner call.";
  const updated = "Verify the intake form before the owner call.";
  const afterContact = "Confirm the follow-up date with the owner.";
  const response = Promise.withResolvers<void>();
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/workspace") return route.fulfill({ json: { mode: "api", localAuth: true, workspace } });
    if (path === "/api/onboarding") {
      const body = route.request().postDataJSON();
      if (body.type === "list") return route.fulfill({ json: demoResults([listing], workspace.employees, body) });
      if (body.type === "update") {
        listing.nextStep = body.input.nextStep;
        listing.version++;
      }
      return route.fulfill({ json: { listing, events: [], more: false, files: [] } });
    }
    if (path !== "/api/ai") return route.abort();
    requests.push(route.request().postDataJSON());
    if (listing.version === 1) {
      await response.promise;
      return route.fulfill({ json: { text: answer } });
    }
    if (requests.length === 2) {
      return route.fulfill({ status: 503, json: { error: { code: "AI_NOT_CONFIGURED", message: "AI unavailable." } } });
    }
    return route.fulfill({ json: { text: listing.updatedAt === createdAt ? updated : afterContact } });
  });
  await page.goto(route);
  await button(page, "Open Grove House").click();
  const detail = dialog(page, listing.name);
  try {
    await expect(detail.getByText("Reviewing listing progress…")).toBeVisible();
  } finally { response.resolve(); }
  await expect(detail.getByText(answer)).toBeVisible();
  await expect(detail).not.toContainText("No next step recorded.");
  await page.screenshot({ path: info.outputPath("listing-analysis.png"), animations: "disabled" });
  await button(detail, "Activity").click();
  await button(detail, "Onboarding").click();
  await expect(detail.getByText(answer)).toBeVisible();
  await page.clock.setFixedTime(new Date(Date.now() + 86_400_000));
  await page.reload();
  await expect(detail.getByText(answer)).toBeVisible();
  expect(requests).toEqual([{ type: "listing", id: listing.id, version: 1 }]);

  await button(detail, "Edit listing").click();
  const editor = dialog(page, "Edit Listing");
  await expect(editor.getByLabel("Next Step")).toHaveValue("");
  await editor.getByLabel("Next Step").fill("Call the owner on Tuesday.");
  await button(editor, "Save Changes").click();
  await expect(detail).toContainText("Set up AI on the server");
  await expect(detail).toContainText("Call the owner on Tuesday.");
  await expect(detail).not.toContainText(answer);
  expect(requests[1]).toEqual({ type: "listing", id: listing.id, version: 2 });
  expect(requests).toHaveLength(2);

  // Failed attempts are not saved. The next successful analysis replaces the prior revision.
  await page.reload();
  await expect(detail.getByText(updated)).toBeVisible();
  expect(requests[2]).toEqual({ type: "listing", id: listing.id, version: 2 });
  await page.reload();
  await expect(detail.getByText(updated)).toBeVisible();
  expect(requests).toHaveLength(3);

  // Contact activity updates the record timestamp without changing the editable version.
  listing.updatedAt = new Date(Date.parse(createdAt) + 60_000).toISOString();
  await page.reload();
  await expect(detail.getByText(afterContact)).toBeVisible();
  expect(requests[3]).toEqual({ type: "listing", id: listing.id, version: 2 });

  const specialist = workspace.employees.find(person => person.id === "e6")!;
  specialist.pageAccess = { assistant: false };
  workspace.viewerId = specialist.id;
  await page.reload();
  await expect(detail).toContainText("Call the owner on Tuesday.");
  await expect(detail).not.toContainText("AI Analysis");
  expect(requests).toHaveLength(4);
});

test("listing stage shows a risk dot and explains its color on hover and keyboard focus", async ({ page }, info) => {
  await page.clock.setFixedTime(new Date("2030-04-01T16:00:00Z"));
  await page.goto(route);
  const row = page.getByRole("row").filter({ has: button(page, "Open Lakeside Loft") });
  const stage = row.getByRole("cell").nth(1);
  const dot = button(stage, "Yellow risk");
  const reason = "Due within one business day";
  const tooltip = stage.getByRole("tooltip");
  await expect(stage).toHaveText("Intake", { useInnerText: true });
  await expect(dot).toHaveAccessibleDescription(reason);
  await dot.hover();
  await expect(tooltip).toHaveText(reason);
  await page.screenshot({ path: info.outputPath("listing-risk.png"), animations: "disabled" });
  await button(row, "Open Lakeside Loft").hover();
  await expect(tooltip).toBeHidden();
  await button(row, "Open Lakeside Loft").focus();
  await page.keyboard.press("Tab");
  await expect(dot).toBeFocused();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tooltip).toBeHidden();
  await dot.click();
  await expect(tooltip).toBeVisible();
  await expect(dialog(page, "Lakeside Loft")).toHaveCount(0);
});

test("intake requires an address and allows two active listings at the same address", async ({ page }) => {
  await page.goto(route);
  await button(page, "New Listing").click();
  const form = dialog(page, "New Listing");
  const create = button(form, "Create Listing");
  await expect(form).toHaveAccessibleDescription("");
  const name = form.getByLabel("Listing Name", { exact: true });
  const address = form.getByLabel("Property Address", { exact: true });
  await create.click();
  await expect(name).toBeFocused();
  await name.fill("Linden House");
  await create.click();
  await expect(address).toBeFocused();
  await address.fill("18 Willow Lane, Toronto");
  await button(form, "Cancel").click();
  await button(dialog(page, "Discard changes?"), "Keep Editing").click();
  await expect(name).toHaveValue("Linden House");
  await expect(address).toHaveValue("18 Willow Lane, Toronto");
  await form.getByLabel("Sales form completed").fill("2030-04-01");
  await expect(form.getByLabel("Preparation deadline")).toHaveValue("2030-04-10");
  await expect(form.getByLabel("Target Launch")).toHaveValue("2030-04-18");
  await expect(form.getByLabel(/Data & Listing Team|Designated reviewer/)).toHaveCount(0);
  await create.click();
  const detail = dialog(page, "Linden House");
  await expect(detail).toContainText("18 Willow Lane, Toronto");
  await expect(detail.getByLabel("Stage", { exact: true })).toHaveValue("Intake");
  await button(detail, "Close dialog").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await page.getByLabel("Search listings", { exact: true }).fill("18 Willow Lane, Toronto");
  await expect(button(page, "Open Willow House")).toBeVisible();
  await expect(page.getByRole("table").getByText("18 Willow Lane, Toronto", { exact: true })).toHaveCount(2);
  await button(page, "Open Linden House").click();
  await button(detail, "Edit listing").click();
  const edit = dialog(page, "Edit Listing");
  await expect(edit.getByLabel("Sales form completed")).toHaveValue("2030-04-01");
  await expect(edit.getByLabel(/Data & Listing Team|Designated reviewer/)).toHaveCount(0);
});

test("the listings table reflects the sales representative on creation, quick changes and edits", async ({ page }, info) => {
  const sales = (panel: Locator) => panel.getByRole("combobox", { name: "Sales Representative" });
  await page.goto(route);
  const table = page.getByRole("table", { name: "Onboarding listings" });
  const headers = table.getByRole("columnheader");
  await expect(headers.nth(1)).toHaveText("Stage");
  await expect(headers.nth(2)).toHaveText("Sales Representative");
  await expect(headers.nth(3)).toHaveText("Specialist");
  const row = table.getByRole("row").filter({ has: button(page, "Open Maple House") });
  const representative = row.getByRole("cell").nth(2);
  await button(page, "New Listing").click();
  const form = dialog(page, "New Listing");
  await form.getByLabel("Listing Name", { exact: true }).fill("Maple House");
  await form.getByLabel("Property Address").fill("31 Maple Lane, Toronto");
  await expect(sales(form)).toHaveValue("");
  await expect(sales(form).locator("option:enabled")).toHaveText(["Yilin", "Evan", "Charles", "Ami", "Other"]);
  await sales(form).selectOption("Yilin");
  await button(form, "Create Listing").click();
  const detail = dialog(page, "Maple House");
  await expect(sales(detail)).toHaveValue("Yilin");
  const specialist = detail.getByRole("combobox", { name: "Assigned to" });
  const original = await specialist.inputValue();
  await button(detail, "Close dialog").click();
  await expect(representative).toHaveAccessibleName("Yilin");
  await button(row, "Open Maple House").click();
  await sales(detail).selectOption("Evan");
  await expect(detail).toHaveAttribute("aria-busy", "false");
  await button(detail, "Close dialog").click();
  await expect(representative).toHaveAccessibleName("Evan");
  await button(row, "Open Maple House").click();
  await page.reload();
  await expect(sales(detail)).toHaveValue("Evan");
  await button(detail, "Edit listing").click();
  const edit = dialog(page, "Edit Listing");
  await expect(sales(edit)).toHaveValue("Evan");
  await sales(edit).selectOption("Other");
  await button(edit, "Save Changes").click();
  await expect(sales(detail)).toHaveValue("Other");
  await page.reload();
  await expect(sales(detail)).toHaveValue("Other");
  await expect(specialist).toHaveValue(original);
  await button(detail, "Close dialog").click();
  await expect(representative).toHaveAccessibleName("Other");
  for (const width of [1902, 1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(representative).toBeVisible();
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    if (width === 390) await expect(representative.getByText("Sales Representative")).toBeVisible();
    await page.screenshot({ path: info.outputPath("representative-" + width + ".png"), animations: "disabled" });
  }
});

test("sales representative stays centered between stage and specialist across screen sizes", async ({ page }, info) => {
  await page.goto(route);
  await button(page, "Open Lakeside Loft").click();
  const detail = dialog(page, "Lakeside Loft");
  await expect(detail.getByRole("combobox", { name: "Sales Representative" })).toHaveValue("");
  await expect(detail.getByRole("checkbox", { name: firstStep })).toBeVisible();
  await expect(detail.getByText("Notify the assigned Account Manager of the new property")).toHaveCount(0);
  async function checkAlignment(panel: Locator, width: number) {
    const controls = panel.locator('select[name="stage"], select[name="salesRepresentative"], select[name="assigneeId"]');
    const boxes = await controls.evaluateAll(items => items.map(item => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return { name: item.getAttribute("name"), x, y, width, height };
    }));
    expect(boxes.map(box => box.name)).toEqual(["stage", "salesRepresentative", "assigneeId"]);
    const [stage, sales, specialist] = boxes;
    for (const box of boxes) {
      expect(Math.abs(box.width - stage.width)).toBeLessThan(1);
      expect(box.height).toBe(stage.height);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    if (width > 520) {
      expect(sales.y).toBe(stage.y);
      expect(specialist.y).toBe(stage.y);
      expect(sales.x).toBeGreaterThan(stage.x + stage.width);
      expect(Math.abs(sales.x - (stage.x + specialist.x) / 2)).toBeLessThan(1);
    } else {
      expect(sales.x).toBe(stage.x);
      expect(specialist.x).toBe(stage.x);
      expect(sales.y).toBeGreaterThan(stage.y + stage.height);
      expect(specialist.y).toBeGreaterThan(sales.y + sales.height);
    }
  }
  for (const width of [1440, 768, 521, 520, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await checkAlignment(detail, width);
    if ([1440, 521, 390].includes(width))
      await detail.screenshot({ path: info.outputPath("routing-" + width + ".png"), animations: "disabled" });
  }
  await page.setViewportSize({ width: 768, height: 900 });
  await button(detail, "Edit listing").click();
  const edit = dialog(page, "Edit Listing");
  await edit.getByLabel("Stage", { exact: true }).selectOption("Go-Live & Handover");
  await edit.getByLabel("Sales Representative", { exact: true }).selectOption("Charles");
  await edit.screenshot({ path: info.outputPath("routing-wrapped.png"), animations: "disabled" });
  await checkAlignment(edit, 768);
});

test("property notes support multiple lines and persist when created, edited and cleared", async ({ page }, info) => {
  await page.goto(route);
  await button(page, "New Listing").click();
  const form = dialog(page, "New Listing");
  const notes = (editor: Locator) => editor.locator("section").filter({ hasText: "Property Details" })
    .locator('label:has-text("Listing URL") + label').getByRole("textbox", { name: "Notes", exact: true });
  const original = "Parking is behind the house.\nUse the side entrance.";
  const updated = "Use the front entrance instead.";
  await form.getByLabel("Listing Name", { exact: true }).fill("Birch House");
  await form.getByLabel("Property Address").fill("41 Birch Lane, Toronto");
  await expect(notes(form)).toHaveValue("");
  await notes(form).fill(original);
  await expect(notes(form)).toHaveValue(original);
  await page.screenshot({ path: info.outputPath("property-notes.png"), animations: "disabled" });
  await button(form, "Create Listing").click();

  const detail = dialog(page, "Birch House");
  const edit = dialog(page, "Edit Listing");
  for (const [saved, next] of [[original, updated], [updated, ""]]) {
    await expect(detail).toContainText(saved);
    await page.reload();
    await expect(detail).toContainText(saved);
    await button(detail, "Edit listing").click();
    await expect(notes(edit)).toHaveValue(saved);
    await notes(edit).fill(next);
    await button(edit, "Save Changes").click();
  }
  await expect(detail).toBeVisible();
  await page.reload();
  await button(detail, "Edit listing").click();
  await expect(notes(edit)).toHaveValue("");
});

test("the pipeline, checklist, owner contact and activity history reflect saved changes", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.goto(route);
  await button(page, "Pipeline").click();
  const pipeline = page.getByRole("region", { name: "Listing pipeline" });
  await button(pipeline, "Open Lakeside Loft").click();
  const detail = dialog(page, "Lakeside Loft");
  const stage = detail.getByLabel("Stage", { exact: true });
  await stage.selectOption("Live");
  await expect(detail.getByRole("alert")).toContainText("Complete the launch checklist");
  await expect(stage).toHaveValue("Intake");
  for (const phase of phases) {
    await expect(detail.getByRole("button", { name: new RegExp(phase + "\\s*Day") })).toBeVisible();
  }
  const advance = button(detail, "Continue to Listing Preparation");
  await advance.click();
  await expect(detail.getByRole("alert")).toContainText("Finish Intake first");
  await expect(stage).toHaveValue("Intake");
  const check = detail.getByRole("checkbox", { name: firstStep });
  for (const [index, step] of intake.entries()) {
    const task = detail.getByRole("checkbox", { name: step.label, exact: true });
    await task.click();
    await expect(task).toBeChecked();
    await expect(detail.getByRole("progressbar")).toHaveAttribute("value", String(index + 1));
  }
  await advance.click();
  await expect(detail.getByRole("alert")).toContainText("Confirm whether an STR licence is required");
  const licence = detail.getByRole("combobox", { name: "STR licence", exact: true });
  const requirements = detail.getByRole("checkbox", { name: /Determine STR licence requirements/ });
  const intakeHeader = detail.getByRole("button", { name: /Intake\s*Day 1/ });
  const progress = detail.getByRole("progressbar");
  await licence.selectOption("Not required");
  await expect(requirements).toHaveCount(0);
  await expect(intakeHeader).toContainText("4/4");
  await expect(progress).toHaveAttribute("value", "4");
  await expect(progress).toHaveAttribute("max", String(checklist.length - 2));
  await licence.selectOption("Required");
  await expect(requirements).toBeChecked();
  await expect(intakeHeader).toContainText("5/5");
  await expect(progress).toHaveAttribute("max", String(checklist.length));
  await requirements.uncheck();
  await expect(intakeHeader).toContainText("4/5");
  await licence.selectOption("Not required");
  await expect(intakeHeader).toContainText("4/4");
  await advance.click();
  await expect(stage).toHaveValue("Listing Preparation");
  await expect(detail.getByRole("checkbox", { name: /Submit the STR licence application/ })).toHaveCount(0);
  for (const milestone of milestones) {
    await expect(detail.getByRole("checkbox", { name: new RegExp("Day " + milestone.day + " ") })).toBeVisible();
  }
  const checkpoint = detail.getByRole("checkbox", { name: /Day 1 / });
  await checkpoint.click();
  await expect(checkpoint).toBeChecked();
  await button(detail, "Edit listing").click();
  const edit = dialog(page, "Edit Listing");
  await edit.getByLabel("Contact Name", { exact: true }).fill("Jordan Reed");
  await edit.getByLabel("Email", { exact: true }).fill("jordan@example.com");
  await edit.getByLabel("Phone", { exact: true }).fill("+1 416 555 0116");
  await edit.getByLabel("Follow-up Date").fill("2030-05-09");
  await edit.getByLabel("Target Launch").fill("2030-05-16");
  await edit.getByLabel("Listing URL").fill("https://example.com/loft");
  await edit.getByLabel("Next Step").fill("Review the gallery with the owner");
  await edit.getByLabel("Blocker").fill("Waiting for photos");
  await button(edit, "Save Changes").click();
  await expect(detail).toContainText("Waiting for photos");
  await expect(detail.getByRole("link", { name: "jordan@example.com" })).toHaveAttribute("href", "mailto:jordan@example.com");
  await expect(detail.getByRole("link", { name: "+1 416 555 0116" })).toHaveAttribute("href", "tel:+14165550116");
  await expect(detail.getByRole("link", { name: "Open Listing" })).toHaveAttribute("href", "https://example.com/loft");
  await page.screenshot({ path: info.outputPath("onboarding-detail.png"), animations: "disabled" });

  await button(detail, "Activity").click();
  const composer = detail.getByLabel("Activity details");
  await expect(button(detail, "Add Note")).toBeDisabled();
  await composer.fill("Photographer booked for Friday");
  await button(detail, "Add Note").click();
  await expect(composer).toHaveValue("");
  await button(detail, "Call").click();
  await composer.fill("Owner confirmed access");
  await button(detail, "Log Call").click();
  const entries = detail.getByRole("listitem");
  await expect(entries.first()).toContainText("Owner confirmed access");
  await expect(entries.nth(1)).toContainText("Photographer booked for Friday");
  await button(detail, "Close dialog").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await button(page, "Listings").click();
  await page.getByLabel("Search listings", { exact: true }).fill("jordan@example.com");
  await expect(button(page, "Open Willow House")).toHaveCount(0);
  await button(page, "Open Lakeside Loft").click();
  await expect(stage).toHaveValue("Listing Preparation");
  await expect(checkpoint).toBeChecked();
  await intakeHeader.click();
  await expect(check).toBeChecked();
  await expect(licence).toHaveValue("Not required");
  await expect(requirements).toHaveCount(0);
  await expect(intakeHeader).toContainText("4/4");
  await expect(detail).toContainText("Review the gallery with the owner");
  await button(detail, "Activity").click();
  await expect(entries.first()).toContainText("Owner confirmed access");
  await expect(entries.nth(1)).toContainText("Photographer booked for Friday");
});

test("waiting tasks retain their owner, required follow-up dates and progress notes", async ({ page }) => {
  await page.goto(route);
  await button(page, "Open Lakeside Loft").click();
  const detail = dialog(page, "Lakeside Loft");
  const progress = button(detail, "Progress for " + firstStep);
  await progress.click();
  const edit = dialog(page, "Task progress");
  const owner = edit.getByLabel("Responsible person");
  const original = await owner.inputValue();
  await edit.getByLabel("Progress status").selectOption("Waiting for Owner");
  await expect(owner).toBeDisabled();
  await edit.getByLabel("Reason for waiting").fill("Awaiting a signed agreement");
  await edit.getByLabel("Expected completion").fill("2030-04-05");
  await button(edit, "Apply progress").click();
  await expect(edit.getByLabel("Next follow-up")).toBeFocused();
  await edit.getByLabel("Next follow-up").fill("2030-04-03");
  await edit.getByLabel("Follow-up note").fill("Called about the agreement");
  await button(edit, "Apply progress").click();
  await expect(progress).toHaveText("Waiting for Owner");
  await expect(detail).toContainText("Awaiting a signed agreement");
  await expect(detail).toContainText("Called about the agreement");
  await expect(detail).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await progress.click();
  await expect(owner).toHaveValue(original);
  await expect(edit.getByLabel("Expected completion")).toHaveValue("2030-04-05");
  await expect(edit.getByLabel("Next follow-up")).toHaveValue("2030-04-03");
  await edit.getByLabel("Progress status").selectOption("Completed");
  await expect(edit.getByLabel("Next follow-up")).toHaveCount(0);
  await button(edit, "Apply progress").click();
  await expect(detail.getByRole("checkbox", { name: firstStep })).toBeChecked();
  await expect(progress).toHaveText("Completed");
  await button(detail, "Activity").click();
  await expect(detail).toContainText("Waiting for Owner");
  await expect(detail).toContainText("Completed " + firstStep);
});

test("a critical issue escalates immediately and can be closed only after resolution", async ({ page }) => {
  await page.goto(route);
  await button(page, "Open Lakeside Loft").click();
  const detail = dialog(page, "Lakeside Loft");
  await button(detail, "Report issue").click();
  const report = dialog(page, "Report issue");
  await report.getByLabel("Severity").selectOption("Critical");
  await expect(report.getByRole("option", { name: "Closed" })).toHaveCount(0);
  await report.getByLabel("Cause and current progress").fill("Missing safety inspection");
  await report.getByLabel("Actions taken").fill("Contacted the inspector");
  await report.getByLabel("Proposed solution and next steps").fill("Arrange a return visit");
  await report.getByLabel("Responsible person").selectOption({ label: "Echo" });
  await report.getByLabel("Estimated resolution").fill("2030-04-05");
  await report.getByLabel(/Other department assistance/).selectOption("Yes");
  await report.getByRole("checkbox", { name: /Significant issue/ }).check();
  await button(report, "Save report").click();
  await expect(detail.getByLabel(/Escalation risk.*Critical issue/)).toBeVisible();
  const issue = detail.getByRole("button", { name: /Missing safety inspection/ });
  await expect(issue).toContainText("Open");
  await expect(detail).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await issue.click();
  const edit = dialog(page, "Update issue");
  await expect(edit.getByLabel("Responsible person").locator("option:checked")).toHaveText("Echo");
  await expect(edit.getByLabel(/Other department assistance/)).toHaveValue("Yes");
  await expect(edit.getByRole("checkbox", { name: /Significant issue/ })).toBeChecked();
  await expect(edit.getByRole("option", { name: "Closed" })).toHaveCount(0);
  await edit.getByLabel("Report status").selectOption("Resolved");
  await button(edit, "Save report").click();
  await expect(issue).toContainText("Resolved");
  await expect(detail.getByLabel(/Escalation risk.*Critical issue/)).toHaveCount(0);
  await issue.click();
  await edit.getByLabel("Report status").selectOption("Closed");
  await button(edit, "Save report").click();
  await expect(issue).toContainText("Closed");
  await expect(detail.getByRole("heading", { name: /Issue reports.*0 active/ })).toBeVisible();
  await button(detail, "Activity").click();
  await expect(detail).toContainText(/Critical issue.*Closed.*Missing safety inspection/);
});

test("readiness has four checks and pricing and guidebook verification belong to Listing Verification", async ({ page }, info) => {
  await page.goto(route);
  await button(page, "Open The Harbour Suite").click();
  const detail = dialog(page, "The Harbour Suite");
  const readiness = detail.getByRole("button", { name: /Readiness Review\s*Days/ });
  const verification = detail.getByRole("button", { name: /Listing Verification\s*Day/ });
  const pricing = detail.getByRole("checkbox", { name: /Confirm the Account Manager has held or scheduled the pricing meeting/ });
  const guidebook = detail.getByRole("checkbox", { name: /Verify guidebook by OB specialist/ });
  await readiness.click();
  await expect(readiness).toContainText("4/4");
  await expect(detail.getByRole("checkbox", { name: /Confirm the photos are ready/ })).toBeVisible();
  await expect(detail.getByText("Complete the Go-Live Readiness Checklist")).toHaveCount(0);
  await expect(pricing).toHaveCount(0);
  await expect(guidebook).toHaveCount(0);
  await verification.click();
  await expect(verification).toContainText("0/5");
  await expect(pricing).toBeEnabled();
  await expect(guidebook).toBeDisabled();
  await expect(button(detail, "Progress for Verify guidebook by OB specialist")).toBeDisabled();
  await pricing.check();
  await expect(verification).toContainText("1/5");
  await expect(detail).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await expect(pricing).toBeChecked();
  await expect(guidebook).toBeDisabled();
  await verification.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("listing-verification.png"), animations: "disabled" });
});

test("reviewer approval opens same-day handover and completing it closes the listing", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(route);
  await button(page, "Open The Harbour Suite").click();
  const detail = dialog(page, "The Harbour Suite");
  const stage = detail.getByLabel("Stage", { exact: true });
  await expect(stage).toHaveValue("Listing Verification");
  await expect(detail.locator("strong").filter({ hasText: /reviewer · Arfey Li/i })).toBeVisible();
  // Arfey is the reviewer and must also be assigned as specialist to verify the guidebook.
  await detail.getByRole("combobox", { name: "Assigned to" }).selectOption({ label: "Arfey Li" });
  await button(detail, "Progress for Verify guidebook by OB specialist").click();
  const progress = dialog(page, "Task progress");
  await expect(progress.getByLabel("Responsible person").locator("option:checked")).toHaveText("Arfey Li");
  await progress.getByLabel("Progress status").selectOption("Completed");
  await button(progress, "Apply progress").click();
  await expect(progress).toHaveCount(0);
  await expect(detail).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await expect(detail.getByRole("checkbox", { name: /Verify guidebook by OB specialist/ })).toBeChecked();
  for (const step of checklist.filter(s => (s.phase === 4 && s.id !== "verifyGuidebook") || s.phase === 5)) {
    await expect(stage).toHaveValue(phases[step.phase]);
    const task = detail.getByRole("checkbox", { name: step.label, exact: true });
    // Approval immediately replaces the verification checklist with handover.
    await task.click();
    if (step.id === "approval") await expect(stage).toHaveValue("Go-Live & Handover");
    else await expect(task).toBeChecked();
    await expect(detail).toHaveAttribute("aria-busy", "false");
  }
  await button(detail, "Complete handover").click();
  await expect(stage).toHaveValue("Live");
  await expect(detail).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await expect(stage).toHaveValue("Live");
  await expect(detail.getByRole("checkbox", { name: /Confirm the listing is published/ })).toBeDisabled();
});

test("archive is reversible, read-only and preserves listing history", async ({ page }) => {
  await page.goto(route);
  const open = button(page, "Open Willow House");
  const detail = dialog(page, "Willow House");
  await open.click();
  await button(detail, "Archive Listing").click();
  await button(dialog(page, "Archive listing?"), "Cancel").click();
  await button(detail, "Archive Listing").click();
  await button(dialog(page, "Archive listing?"), "Confirm Archive").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(open).toHaveCount(0);
  await button(page, "Archived").click();
  await open.click();
  await expect(button(detail, "Edit listing")).toHaveCount(0);
  await expect(detail.getByLabel("Stage", { exact: true })).toBeDisabled();
  await expect(detail.getByRole("checkbox", { name: "Conduct the onboarding meeting" })).toBeDisabled();
  await expect(button(detail, "Report issue")).toBeDisabled();
  await button(detail, "Restore Listing").click();
  await button(dialog(page, "Restore listing?"), "Confirm Restore").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await open.click();
  await expect(button(detail, "Edit listing")).toBeVisible();
  await button(detail, "Activity").click();
  await expect(detail).toContainText("Restored the listing");
  await expect(detail).toContainText("Archived the listing");
});

test("mobile dark mode keeps both listing views and the editor usable", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("castle-dark", "true"));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(route);
  await expect(button(page, "Open Willow House")).toBeVisible();
  for (const view of ["Pipeline", "Listings"]) {
    await button(page, view).click();
    await expect(button(page, "Open Willow House")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("onboarding-mobile.png"), animations: "disabled" });
  await button(page, "New Listing").click();
  const form = dialog(page, "New Listing");
  await form.getByLabel("Listing Name", { exact: true }).fill("Rose Cottage");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(button(form, "Create Listing")).toBeInViewport({ ratio: 1 });
    await expect(form.getByLabel("Listing Name", { exact: true })).toBeInViewport({ ratio: 1 });
    expect(await form.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("onboarding-intake-mobile.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await button(dialog(page, "Discard changes?"), "Discard Changes").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button(page, "Open Rose Cottage")).toHaveCount(0);
  const last = button(page, "Open Queen West Studio");
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(dialog(page, "Queen West Studio")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(last).toBeInViewport();
});
