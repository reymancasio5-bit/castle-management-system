import assert from "node:assert/strict";
import test from "node:test";
import {
  changeListing, checklist, emptyListing, followUpDue, laneSize, listingInput, listingInputSchema, listingRequest, listingSchema, pageSize,
  planListingBatch, type Listing, type ListingBatch, type ListingInput, type ListingQuery, type TeamMember,
} from "../src/lib/onboarding";
import { listingAlerts } from "../src/lib/onboarding-alerts";
import { listingContext } from "../src/lib/ai-context";
import { demoResults } from "../src/lib/onboarding-demo";
import {
  activeChecks, blankTask, businessDate, deadline, defaultPlan, elapsedBusinessDays, onboardingToday, phaseOwner, phases,
  riskForTask, risks, stageProgress, worstRisk, type Issue, type Plan, type TaskState,
} from "../src/lib/onboarding-plan";

const actor: TeamMember = { id: "member", name: "Onboarding member", initials: "OM", color: "#eee", role: "Employee" };
const lead: TeamMember = { ...actor, id: "lead", name: "Arfey", role: "Administrator" };
const reviewer: TeamMember = { ...actor, id: "reviewer", name: "Reyman", role: "Administrator" };
const writer = { ...actor, id: "writer", name: "Listing specialist" };
const people = [actor, reviewer, lead, writer];
const input = { ...emptyListing(actor.id), name: "Garden suite", address: "41 Maple Lane", plan: defaultPlan("2030-04-01") };
const create = { type: "create", input } as const;
const plan: Plan = { ...input.plan, licence: "Not required", listingOwnerId: writer.id };
const through = (phase: number) => activeChecks(plan).filter(step => step.phase <= phase).map(step => step.id);
const preparation: ListingInput = { ...input, plan, stage: "Listing Preparation", checklist: through(0) };
const verification: ListingInput = { ...input, plan, stage: "Listing Verification", checklist: through(3) };
const guidebookChecked = { ...verification, checklist: [...through(3), "verifyGuidebook"] };
const issue: Issue = { id: "report", ownerId: writer.id, severity: "Minor", significant: false, status: "Open",
  cause: "Chipped paint", actions: "Notified owner", next: "Repaint", estimated: "2099-04-22", assistance: "No" };

function start(fields: Partial<ListingInput> = {}, by = actor) {
  return changeListing({ type: "create", input: listingInputSchema.parse({ ...input, ...fields }) }, undefined, by, people).listing;
}

function edit(previous: Listing, patch: Partial<ListingInput>, by = actor) {
  return changeListing({ type: "update", id: previous.id, version: previous.version,
    input: listingInputSchema.parse({ ...listingInput(previous), ...patch }) }, previous, by, people);
}

test("the six stages span 14 business days with same-day handover after approval", () => {
  assert.deepEqual(phases.map((_, phase) => deadline(plan, phase)), [
    "2030-04-01", "2030-04-10", "2030-04-12", "2030-04-16", "2030-04-17", "2030-04-18",
  ]);
  assert.equal(deadline(plan, 5, "2030-04-11"), "2030-04-11");
  assert.equal(businessDate("2030-03-30"), "2030-04-01");
  assert.equal(businessDate("2030-04-05", 1), "2030-04-08");
  assert.equal(elapsedBusinessDays("2030-04-05", "2030-04-07"), 0);
  assert.equal(elapsedBusinessDays("2030-04-05", "2030-04-16"), 7);
  assert.equal(onboardingToday(new Date("2030-04-02T02:00:00Z")), "2030-04-01");
});

test("legacy stages keep their saved checks and receive a plan from the original creation date", () => {
  const saved: Partial<Listing> = start({ checklist: ["agreement", "property"] });
  delete saved.plan;
  for (const [stage, expected] of [["Collecting details", "Listing Preparation"], ["Listing setup", "Listing Creation"],
    ["Review", "Listing Verification"]]) {
    const migrated = listingSchema.parse({ ...saved, stage, createdAt: "2030-04-02T02:00:00.000Z" });
    assert.equal(migrated.stage, expected);
    assert.equal(migrated.plan.start, "2030-04-01");
    assert.deepEqual(migrated.checklist, saved.checklist);
  }
  const historical = listingSchema.parse({ ...saved, stage: "Live" });
  assert.equal(edit(historical, { nextStep: "Renew licence" }).listing.stage, "Live");
  assert.throws(() => start({ stage: "Live", plan: { ...plan, priorHandover: true } }), { code: "INVALID_PLAN" });
});

test("Intake advances with four checks when no licence is needed and drops retired tasks on read", () => {
  const intake = ["agreement", "sales", "supplyList", "schedule"];
  assert.deepEqual(through(0), intake);
  const saved = start({ plan, checklist: intake, followUp: "2030-04-08" });
  const completed = { ...blankTask, status: "Completed", note: "Reviewed" };
  const previous = {
    ...saved, checklist: [...intake, "notifyAM", "readiness"],
    plan: { ...plan, tasks: { agreement: completed, notifyAM: completed, readiness: completed } },
    taskUpdates: { agreement: "2030-04-01", notifyAM: "2030-04-02", readiness: "2030-04-03" },
  };
  const migrated = listingSchema.parse(previous);
  assert.deepEqual(migrated.checklist, intake);
  assert.deepEqual(migrated.plan.tasks, { agreement: completed });
  assert.deepEqual(migrated.taskUpdates, { agreement: "2030-04-01" });
  assert.equal(stageProgress(migrated), "Completed");
  assert.equal(edit(migrated, { stage: "Listing Preparation" }).listing.stage, "Listing Preparation");
  assert.equal(listingInputSchema.safeParse({ ...input, checklist: ["notifyAM"] }).success, false);
  assert.equal(listingInputSchema.safeParse({ ...input, checklist: ["readiness"] }).success, false);
  assert.equal(listingInputSchema.safeParse({ ...input, plan: previous.plan }).success, false);

  const waiting = { ...blankTask, status: "Waiting for Internal Team", followUp: "2030-04-02" };
  const pending = listingSchema.parse({ ...saved, nextFollowUp: waiting.followUp, plan: { ...plan, tasks: { readiness: waiting } } });
  assert.equal(pending.nextFollowUp, saved.followUp);
  assert.equal(followUpDue(pending, waiting.followUp), false);
  assert.equal(edit(pending, { stage: "Listing Preparation" }).listing.stage, "Listing Preparation");
});

test("licence steps, reminders and progress follow the selection without losing prior work", () => {
  const waiting: TaskState = { ...blankTask, status: "Waiting for Owner", reason: "Documents",
    followUp: "2030-04-02", expected: "2030-04-04", ownerId: actor.id };
  const original = start({ checklist: through(0), plan: { ...plan, licence: "Required", renewal: "2030-04-01",
    tasks: { licenceCheck: waiting } } });
  assert.equal(stageProgress(original), "Waiting for Owner");
  const skipped = edit(original, { plan: { ...original.plan, licence: "Not required" } }).listing;
  assert.equal(stageProgress(skipped), "Completed");
  assert.equal(skipped.nextFollowUp, "");
  assert.deepEqual(risks(skipped, waiting.followUp), []);
  assert.deepEqual(listingAlerts([skipped], people, actor.id, waiting.followUp), []);
  assert.equal(listingContext(skipped, waiting.followUp).licenceRenewal, null);
  const restored = edit(skipped, { plan: original.plan }).listing;
  assert.equal(restored.nextFollowUp, waiting.followUp);
  assert.equal(stageProgress(restored), "Waiting for Owner");
  assert.throws(() => edit(restored, { stage: "Listing Preparation" }), /Determine STR licence/);
});

test("existing pricing progress moves to verification and past handovers need no new sign-off", () => {
  const saved = start(verification);
  const migrated = listingSchema.parse({ ...saved, checklist: [...through(3), "readiness", "pricing"],
    plan: { ...plan, tasks: { pricing: { ...blankTask, status: "Completed", note: "Meeting confirmed" } } } });
  assert.equal(migrated.plan.tasks.pricing.note, "Meeting confirmed");
  assert.ok(migrated.checklist.includes("pricing"));
  assert.deepEqual(activeChecks(plan).filter(step => step.phase === 2).map(step => step.id),
    ["evidence", "property", "operations", "photos"]);
  assert.deepEqual(activeChecks(plan).filter(step => step.phase === 4).map(step => step.id),
    ["content", "configuration", "pricing", "verifyGuidebook", "approval"]);
  assert.equal(stageProgress(migrated), "In Progress");
  const live = listingSchema.parse({ ...saved, stage: "Live",
    checklist: [...through(5).filter(id => id !== "verifyGuidebook"), "readiness"] });
  assert.equal(live.plan.priorHandover, true);
  assert.ok(!live.checklist.includes("verifyGuidebook"));
  assert.equal(listingContext(live, plan.start).checklist.completed, activeChecks(live.plan).length);
  assert.equal(edit(live, { notes: "Owner contacted" }).listing.stage, "Live");
  const reopened = edit(live, { stage: "Listing Verification" }).listing;
  assert.equal(reopened.plan.priorHandover, undefined);
  assert.throws(() => edit(reopened, { stage: "Live" }), /Complete the launch checklist/);
});

test("sales representative is optional, validated and independent of the specialist", () => {
  assert.equal(start().salesRepresentative, undefined);
  for (const salesRepresentative of ["Yilin", "Evan", "Charles", "Ami", "Other"] as const) {
    const saved = start({ salesRepresentative });
    assert.equal(listingInput(listingSchema.parse(saved)).salesRepresentative, salesRepresentative);
  }
  assert.equal(listingInputSchema.safeParse({ ...input, salesRepresentative: "Unknown" }).success, false);
  const changed = edit(start({ salesRepresentative: "Charles" }), { salesRepresentative: "Ami" });
  assert.equal(changed.listing.assigneeId, actor.id);
  assert.equal(changed.listing.salesRepresentative, "Ami");
  assert.match(changed.event.text, /sales representative to Ami/);
  const olderClient = edit(changed.listing, { salesRepresentative: undefined, assigneeId: writer.id });
  assert.equal(olderClient.listing.salesRepresentative, "Ami");
  assert.equal(olderClient.event.text, "Assigned to " + writer.name);
});

test("intake accepts partial property information and rejects unsafe URLs or forged identities", () => {
  assert.equal(listingRequest.parse(create).type, "create");
  assert.equal(input.propertyType, "Unspecified");
  for (const extra of [
    { id: "forged" }, { actorId: "other" }, { role: "Administrator" }, { archived: false }, { version: 3 },
    { approvedOn: "2030-04-01" }, { taskUpdates: {} }, { prepStarted: "2030-04-01" },
  ]) {
    assert.equal(listingRequest.safeParse({ ...create, ...extra }).success, false);
    assert.equal(listingRequest.safeParse({ ...create, input: { ...input, ...extra } }).success, false);
  }
  for (const listingUrl of ["javascript:void(0)", "data:text/plain,foo", "https://user:pass@example.org"]) {
    assert.equal(listingInputSchema.safeParse({ ...input, listingUrl }).success, false);
  }
  assert.ok(listingInputSchema.safeParse({ ...input, listingUrl: "https://example.org/listing" }).success);
});

test("listing links stay private to detail, survive edits from summaries and require safe URLs", () => {
  const link = { name: "Private budget", url: "https://docs.google.com/spreadsheets/d/private-budget/edit#gid=4" };
  const original = start({ attachmentLinks: [link] });
  const query: ListingQuery = { type: "list", view: "pipeline", page: 1, sort: "recent", filter: "all", search: "",
    stage: "", assigneeId: "", today: "2030-04-02" };
  const summary = demoResults([original], people, query).listings[0];
  assert.equal(summary.attachmentLinks, undefined);
  assert.doesNotMatch(JSON.stringify(listingContext(original, query.today)), /private|google\.com/i);
  const editFromBoard = changeListing({ type: "update", id: summary.id, version: summary.version,
    input: listingInput(summary) }, original, actor, people);
  assert.deepEqual(editFromBoard.listing.attachmentLinks, [link]);
  const removed = edit(editFromBoard.listing, { attachmentLinks: [] });
  assert.deepEqual(removed.listing.attachmentLinks, []);
  assert.match(removed.event.text, /Updated attachment links/);
  assert.doesNotMatch(removed.event.text, /private|google\.com/i);
  for (const url of ["javascript:alert(1)", "file:///secret", "https://user:pass@example.com"]) {
    assert.equal(listingInputSchema.safeParse({ ...input, attachmentLinks: [{ ...link, url }] }).success, false);
  }
});

test("property notes work on older listings without changing saved assignments or copying notes to activity", () => {
  const legacy: Partial<Listing> = start({ plan: { ...plan, reviewerId: lead.id } }, lead);
  delete legacy.notes;
  const previous = listingSchema.parse(legacy);
  assert.equal(previous.notes, "");
  const notes = "Parking in the rear.\nUse the side entrance.";
  const { listing, event } = edit(previous, { notes });
  assert.equal(listing.notes, notes);
  assert.equal(listing.plan.listingOwnerId, writer.id);
  assert.equal(listing.plan.reviewerId, lead.id);
  assert.equal(event.text, "Updated property notes");
  assert.equal(edit(listing, { bedrooms: 3 }).listing.notes, notes);
  assert.equal(edit(listing, { notes: "" }).listing.notes, "");
  assert.equal(listingInputSchema.safeParse({ ...input, notes: "a".repeat(4001) }).success, false);
});

test("a current specialist is required for manual creation and each stage uses its assigned owner", () => {
  assert.equal(listingInputSchema.safeParse({ ...input, assigneeId: "" }).success, false);
  assert.throws(() => start({ assigneeId: "absent" }), { code: "INVALID_ASSIGNEE" });
  assert.throws(() => start({ plan: { ...plan, listingOwnerId: "absent" } }), { code: "INVALID_PLAN" });
  assert.deepEqual(phases.map((_, index) => phaseOwner(preparation, index, people)),
    [actor.id, actor.id, actor.id, writer.id, reviewer.id, lead.id]);
});

test("only unassigned Intake listings can stay blank during an edit", () => {
  const assigned = start();
  const input = { ...listingInput(assigned), assigneeId: "" };
  const update = { type: "update", id: assigned.id, version: assigned.version, input } as const;
  assert.equal(listingRequest.safeParse(update).success, true);
  assert.equal(listingRequest.safeParse({ ...update, input: { ...preparation, assigneeId: "" } }).success, false);
  assert.throws(() => changeListing(update, assigned, actor, people), { code: "INVALID_ASSIGNEE" });
  assert.throws(() => changeListing({ type: "create", input }, undefined, actor, people), { code: "INVALID_ASSIGNEE" });
  const unassigned = { ...assigned, assigneeId: "" };
  assert.equal(changeListing(update, unassigned, actor, people).listing.assigneeId, "");
  const selected = changeListing({ ...update, input: { ...input, assigneeId: writer.id } }, unassigned, actor, people);
  assert.equal(selected.listing.assigneeId, writer.id);
  assert.equal(selected.event.actorId, actor.id);
  assert.equal(selected.event.text, "Assigned to " + writer.name);
});

test("unavailable past assignments do not prevent editing notes or grant approval to someone else", () => {
  const previous = start({ ...verification, plan: { ...plan, reviewerId: lead.id } }, lead);
  const command = { type: "update", id: previous.id, version: previous.version,
    input: { ...listingInput(previous), notes: "Front door faces Maple Lane." } } as const;
  const remaining = [actor, reviewer];
  const { listing } = changeListing(command, previous, actor, remaining);
  assert.equal(listing.notes, command.input.notes);
  assert.equal(listing.plan.reviewerId, lead.id);
  assert.equal(listing.plan.listingOwnerId, writer.id);
  assert.throws(() => changeListing({ ...command, input: { ...command.input, checklist: through(4) } },
    previous, reviewer, remaining), { code: "FORBIDDEN" });
});

test("waiting requires a reason, expected completion and next contact, with the original owner retained", () => {
  const task: TaskState = { ...blankTask, status: "Waiting for Owner", reason: "Owner away",
    expected: "2030-04-04", followUp: "2030-04-03", note: "Sent supplies list" };
  const waiting = (patch: Partial<TaskState> = {}) => ({ ...plan, tasks: { supplies: { ...task, ...patch } } });
  for (const patch of [{ reason: "" }, { expected: "" }, { followUp: "" }, { status: "On Hold" as const, reason: "" }]) {
    assert.equal(listingInputSchema.safeParse({ ...preparation, plan: waiting(patch) }).success, false);
  }
  const initial = start(preparation);
  const { listing } = edit(initial, { plan: waiting() });
  assert.equal(stageProgress(listing), "Waiting for Owner");
  assert.equal(listing.plan.tasks.supplies.ownerId, actor.id);
  assert.equal(listing.taskUpdates?.supplies, onboardingToday());
  assert.equal(listing.nextFollowUp, "2030-04-03");
  assert.equal(followUpDue(listing, "2030-04-02"), false);
  assert.equal(followUpDue(listing, "2030-04-03"), true);
  assert.throws(() => edit(listing, { plan: waiting({ ownerId: writer.id }) }), { code: "INVALID_PLAN" });
  assert.equal(listingInputSchema.safeParse({ ...preparation, plan: waiting({ status: "Completed" }) }).success, false);
});

test("future tasks may start early but advancing requires prior checks and STR assessment or submission", () => {
  const early = start({ plan: { ...plan, tasks: { airbnb: { ...blankTask, status: "In Progress" } } } });
  assert.equal(stageProgress(early), "Not Started");
  assert.ok(risks(early, plan.start).some(risk => risk.key === "airbnb"));
  assert.ok(!risks(early, plan.start).some(risk => risk.key === "guidebook"));
  assert.throws(() => edit(early, { stage: "Listing Preparation" }), { code: "INVALID_PLAN" });
  assert.throws(() => start({ ...preparation, plan: input.plan }), /licence/i);
  const readiness: ListingInput = { ...input, stage: "Readiness Review", plan, checklist: through(1) };
  assert.equal(start(readiness).stage, readiness.stage);
  const required = { ...readiness, checklist: [...through(1), "licenceCheck", "licence"] };
  assert.throws(() => start({ ...required, plan: { ...plan, licence: "Required" } }), /submit/i);
  assert.equal(start({ ...required, plan: { ...plan, licence: "Submitted" } }).stage, readiness.stage);
  assert.throws(() => start({ checklist: ["published"] }), /approv/i);
});

test("requesting an extension leaves dates unchanged until the lead revises the preparation deadline", () => {
  const current = start(preparation);
  const daySeven = { ...plan, checkpoints: [1, 2, 3, 5, 7] };
  assert.throws(() => edit(current, { plan: daySeven }), /Day 7/);
  assert.ok(edit(current, { plan: { ...daySeven, issues: [issue] } }).listing.plan.checkpoints.includes(7));
  const requested = edit(current, { plan: { ...daySeven, extension: "Photography postponed" } });
  assert.match(requested.event.text, /Requested preparation extension/);
  assert.equal(requested.listing.targetDate, "2030-04-18");
  const extended = { ...daySeven, prepDeadline: "2030-04-12" };
  assert.throws(() => edit(requested.listing, { plan: extended }), { code: "FORBIDDEN" });
  assert.throws(() => edit(requested.listing, { plan: { ...plan, start: "2030-04-04" } }), { code: "FORBIDDEN" });
  for (const prepDeadline of ["2030-04-01", "2030-04-13"]) {
    assert.equal(listingInputSchema.safeParse({ ...preparation, plan: { ...plan, prepDeadline } }).success, false);
  }
  const revised = edit(requested.listing, { plan: extended }, lead);
  assert.equal(revised.listing.targetDate, "2030-04-22");
  assert.equal(deadline(extended, 0), plan.start);
  assert.match(revised.event.text, /Changed preparation deadline/);
});

test("guidebook verification belongs to the assigned specialist while pricing and approval stay with the reviewer", () => {
  const ready = start(verification);
  const noGuidebook = through(4).filter(id => id !== "verifyGuidebook");
  assert.throws(() => edit(ready, { checklist: noGuidebook }, reviewer), /specialist must verify the guidebook/);
  assert.throws(() => edit(ready, guidebookChecked, reviewer), { code: "FORBIDDEN" });
  assert.throws(() => edit(ready, { ...guidebookChecked, assigneeId: writer.id }, writer), { code: "FORBIDDEN" });
  assert.throws(() => edit(ready, { checklist: [...through(3), "pricing"] }), { code: "FORBIDDEN" });
  const waiting: TaskState = { ...blankTask, status: "Waiting for Internal Team", followUp: "2030-04-14",
    expected: "2030-04-16", reason: "Awaiting revisions" };
  const taskPlan = { ...plan, tasks: { verifyGuidebook: waiting } };
  assert.throws(() => edit(ready, { plan: taskPlan }, reviewer), { code: "FORBIDDEN" });
  const pending = edit(ready, { plan: taskPlan }).listing;
  assert.equal(pending.plan.tasks.verifyGuidebook.ownerId, actor.id);
  const moved = edit(pending, { assigneeId: writer.id }).listing;
  assert.equal(moved.plan.tasks.verifyGuidebook.ownerId, writer.id);
  const due = deadline(plan, 4);
  assert.equal(risks(moved, due).find(risk => risk.key === "verifyGuidebook")?.ownerId, writer.id);
  assert.ok(listingAlerts([moved], people, writer.id, due).some(alert => alert.title.includes("Listing Verification")));
  assert.deepEqual(listingAlerts([moved], people, actor.id, due), []);
  const checked = edit(ready, guidebookChecked).listing;
  assert.throws(() => edit(checked, { checklist: through(4).filter(id => id !== "pricing") }, reviewer), { code: "INVALID_PLAN" });
  assert.throws(() => edit(checked, { checklist: through(3), stage: "Listing Creation",
    plan: { ...plan, correction: "Wrong price" } }, reviewer), { code: "FORBIDDEN" });
  const returned = edit(checked, { stage: "Listing Creation", plan: { ...plan, correction: "Wrong price" } }, reviewer).listing;
  assert.ok(returned.checklist.includes("verifyGuidebook"));
});

test("only administrators designate a reviewer and a missing reviewer cannot be replaced by the specialist", () => {
  const ready = start(guidebookChecked);
  const designate = { plan: { ...plan, reviewerId: writer.id } };
  assert.throws(() => edit(ready, designate, writer), { code: "FORBIDDEN" });
  const designated = edit(ready, designate, lead).listing;
  assert.throws(() => edit(designated, { checklist: through(4) }, reviewer), { code: "FORBIDDEN" });
  assert.ok(edit(designated, { checklist: through(4) }, writer).listing.approvedOn);
  const command = { type: "update", id: ready.id, version: ready.version,
    input: { ...verification, checklist: through(4) } } as const;
  assert.throws(() => changeListing(command, ready, actor, [actor, lead, writer]), { code: "FORBIDDEN" });
  assert.throws(() => changeListing(command, ready, lead, people), { code: "FORBIDDEN" });
  assert.ok(changeListing(command, ready, lead, [actor, lead, writer]).listing.approvedOn);
});

test("only a reviewer can return or approve a listing, with publication and handover following verification", () => {
  const ready = start(verification);
  const correction: Partial<ListingInput> = { stage: "Listing Creation", plan: { ...plan, correction: "Check rates" } };
  assert.throws(() => edit(ready, correction), { code: "FORBIDDEN" });
  const returned = edit(ready, correction, reviewer).listing;
  assert.ok(listingAlerts([returned], people, writer.id, plan.start).some(item => item.title === "Verification returned"));
  assert.throws(() => edit(returned, { plan }, writer), { code: "INVALID_PLAN" });
  assert.throws(() => edit(returned, { stage: "Listing Verification" }, writer), { code: "INVALID_PLAN" });
  const resubmitted = edit(returned, verification, writer).listing;
  assert.throws(() => edit(resubmitted, { checklist: through(4) }), { code: "FORBIDDEN" });
  assert.throws(() => edit(resubmitted, { checklist: [...through(3), "approval"] }, reviewer), { code: "INVALID_PLAN" });
  const checked = edit(resubmitted, guidebookChecked).listing;
  assert.throws(() => edit(checked, { checklist: through(4), blocker: "Owner concern" }, reviewer), { code: "INVALID_PLAN" });
  const approved = edit(checked, { checklist: through(4) }, reviewer).listing;
  assert.equal(approved.stage, "Go-Live & Handover");
  assert.equal(approved.approvedOn, onboardingToday());
  assert.equal(deadline(approved.plan, 5, approved.approvedOn), approved.approvedOn);
  const live = edit(approved, { checklist: through(5), stage: "Live" }, lead).listing;
  assert.equal(stageProgress(live), "Completed");
  assert.deepEqual(risks(live, "2030-04-29"), []);
});

test("issue reports require an active owner, stay on file and must be resolved before closure", () => {
  for (const issues of [[{ ...issue, cause: "" }], [{ ...issue, estimated: "" }], [issue, issue],
    [{ ...issue, severity: "Critical", status: "Approved after launch" }]]) {
    assert.equal(listingInputSchema.safeParse({ ...input, plan: { ...plan, issues } }).success, false);
  }
  assert.throws(() => start({ plan: { ...plan, issues: [{ ...issue, ownerId: "removed" }] } }), { code: "INVALID_PLAN" });
  const open = start({ plan: { ...plan, issues: [issue] } });
  const close = { ...plan, issues: [{ ...issue, status: "Closed" as const }] };
  assert.throws(() => edit(open, { plan }), { code: "INVALID_PLAN" });
  assert.throws(() => edit(open, { plan: close }), { code: "INVALID_PLAN" });
  const resolved = edit(open, { plan: { ...plan, issues: [{ ...issue, status: "Resolved" }] } }).listing;
  assert.equal(edit(resolved, { plan: close }).listing.plan.issues[0].status, "Closed");
});

test("critical issues stop handoff, major issues must precede check-in and minor deferrals require the lead", () => {
  const critical: Plan = { ...plan, issues: [{ ...issue, severity: "Critical" }] };
  const review = start({ stage: "Readiness Review", checklist: through(2), plan: critical });
  assert.throws(() => edit(review, { stage: "Listing Creation" }), /critical/i);
  const major: Plan = { ...plan, issues: [{ ...issue, severity: "Major" }] };
  const ready = start(guidebookChecked);
  const approve = (next: Plan) => edit(ready, { plan: next, checklist: through(4) }, reviewer);
  assert.throws(() => approve(major), /check-in/i);
  assert.throws(() => approve({ ...major, checkIn: issue.estimated }), /check-in/i);
  assert.ok(approve({ ...major, checkIn: "2099-04-23" }).listing.approvedOn);
  const minor = edit(ready, { plan: { ...plan, issues: [issue] } }).listing;
  assert.throws(() => edit(minor, { checklist: through(4) }, reviewer), /minor/i);
  const defer: Plan = { ...plan, issues: [{ ...issue, status: "Approved after launch" }] };
  assert.throws(() => edit(minor, { plan: defer }, reviewer), { code: "FORBIDDEN" });
  const deferred = edit(minor, { plan: defer }, lead).listing;
  assert.ok(edit(deferred, { checklist: through(4) }, reviewer).listing.approvedOn);
});

test("risk distinguishes inactivity, waiting, missed follow-up, deadlines and three business days overdue", () => {
  const risk = (today: string, waiting = false, followUp = "") =>
    riskForTask("2030-04-12", "2030-04-05", followUp, waiting, today);
  assert.equal(risk("2030-04-08").level, "Green");
  assert.equal(risk("2030-04-09").level, "Yellow");
  assert.equal(risk("2030-04-09", true).level, "Green");
  assert.deepEqual(risk("2030-04-09", true, "2030-04-08"), { level: "Red", reason: "Missed follow-up" });
  assert.equal(risk("2030-04-11", true).level, "Yellow");
  assert.equal(risk("2030-04-16", true).level, "Red");
  assert.equal(risk("2030-04-17", true).level, "Escalation");
});

test("preparation reminders follow the actual start, skip weekends and clear confirmed milestones", () => {
  const listing = { ...start(preparation), prepStarted: "2030-04-05",
    plan: { ...plan, checkpoints: [2], extension: "Owner away" } };
  const reminders = (today: string) => listingAlerts([listing], people, actor.id, today)
    .filter(item => item.title.startsWith("Preparation ·")).map(item => item.title);
  assert.deepEqual(reminders("2030-04-04"), []);
  assert.deepEqual(reminders("2030-04-08"), ["Preparation · Day 1"]);
  assert.deepEqual(reminders("2030-04-15"), [1, 3, 5, 7].map(day => "Preparation · Day " + day));
  const extension = "Deadline extension requested";
  assert.ok(listingAlerts([listing], people, lead.id, plan.start).some(item => item.title === extension));
  assert.ok(!listingAlerts([listing], people, actor.id, plan.start).some(item => item.title === extension));
});

test("stage alerts group matching tasks and route escalation only to the owner and lead", () => {
  const listing = start();
  const alerts = (viewer: TeamMember, today: string) => listingAlerts([listing], people, viewer.id, today);
  assert.deepEqual(alerts(actor, plan.start).map(item => item.title), ["Yellow · Intake"]);
  assert.deepEqual(alerts(lead, plan.start), []);
  assert.deepEqual(alerts(lead, "2030-04-02").map(item => item.title), ["Red · Intake"]);
  const today = "2030-04-04";
  for (const viewer of [lead, actor]) {
    const notices = alerts(viewer, today);
    assert.deepEqual(notices.map(item => item.title), ["Escalation · Intake"]);
    assert.equal(notices[0].recipientId, viewer.id);
    assert.equal(notices[0].listingId, listing.id);
  }
  assert.deepEqual(alerts(writer, today), []);
  assert.deepEqual(listingAlerts([listing], [lead], actor.id, today), []);
  assert.deepEqual(listingAlerts([{ ...listing, archived: true }], people, actor.id, today), []);
});

test("significant issues escalate immediately, and licence reminders continue after launch", () => {
  const reported = start({ plan: { ...plan, issues: [{ ...issue, significant: true }] } });
  assert.equal(worstRisk(reported, plan.start).level, "Escalation");
  for (const viewer of [lead, writer]) {
    assert.ok(listingAlerts([reported], people, viewer.id, plan.start).some(item => item.body.includes("Minor issue")));
  }
  const live = start({ stage: "Live", assigneeId: reviewer.id, checklist: checklist.map(step => step.id),
    plan: { ...plan, licence: "Submitted", licenceFollowUp: "2030-04-19", renewal: "2030-04-22" } }, reviewer);
  assert.deepEqual(risks(live, "2030-04-22").map(risk => [risk.key, risk.level]),
    [["licenceDue", "Red"], ["renewal", "Yellow"]]);
});

test("going live requires all distinct valid checks, a current assignee and no blocker", () => {
  const checks = checklist.map(item => item.id);
  const live: ListingInput = { ...input, stage: "Live", checklist: checks, plan: { ...plan, licence: "Approved" } };
  assert.ok(listingInputSchema.safeParse(live).success);
  for (const override of [
    { checklist: checks.slice(1) }, { checklist: [...checks.slice(1), checks[1]] },
    { checklist: [...checks.slice(1), "unknown"] }, { blocker: "Pending approval" }, { assigneeId: "" },
    { plan: { ...plan, licence: "Submitted" } }, { plan: { ...plan, correction: "Incorrect photos" } },
  ]) assert.equal(listingInputSchema.safeParse({ ...live, ...override }).success, false);
  assert.throws(() => changeListing({ ...create, input: live }, undefined, actor, []), { code: "INVALID_ASSIGNEE" });
});

test("a concurrent contact log preserves a pending edit and a later stale edit is rejected", () => {
  const { listing } = changeListing(create, undefined, actor, [actor]);
  const log = changeListing({ type: "log", id: listing.id, kind: "Email", text: "Confirmed." }, listing, actor, [actor]);
  assert.equal(log.listing.version, listing.version);
  const update = { type: "update" as const, id: listing.id, version: listing.version, input: preparation };
  assert.equal(log.listing.lastContact, onboardingToday());
  const saved = changeListing(update, log.listing, actor, people);
  assert.equal(saved.listing.lastContact, log.listing.lastContact);
  assert.match(saved.event.text, /Moved from Intake to Listing Preparation/);
  assert.throws(() => changeListing(update, saved.listing, actor, people), { code: "STALE_LISTING" });
});

test("listing batches require distinct, versioned targets and accept up to one page", () => {
  const { id, version, updatedAt } = start();
  const target = { id, version, updatedAt };
  const command: ListingBatch = { type: "batch", action: "delete", listings: [target] };
  const page = Array.from({ length: pageSize }, (_, index) => ({ ...target, id: "item-" + index }));
  assert.deepEqual(listingRequest.parse(command), command);
  assert.ok(listingRequest.safeParse({ ...command, listings: page }).success);
  for (const listings of [
    [], [...page, target], [target, { ...target, version: version + 1 }], [{ id, version }],
    [{ id, updatedAt }], [{ ...target, archived: true }],
  ]) assert.equal(listingRequest.safeParse({ ...command, listings }).success, false);
  assert.equal(listingRequest.safeParse({ ...command, action: "unknown" }).success, false);
});

test("listing batches check each selection and protect newer edits and activity", () => {
  const first = start();
  const second = start({ address: "42 Maple Lane" });
  const selected = [first, second].map(({ id, version, updatedAt }) => ({ id, version, updatedAt }));
  const remove: ListingBatch = { type: "batch", action: "delete", listings: selected };
  const execute = (items: Listing[]) => planListingBatch(remove, items, actor, people);
  assert.throws(() => execute([first]), { code: "NOT_FOUND" });
  assert.throws(() => execute([first, { ...second, version: second.version + 1 }]), { code: "STALE_LISTING" });
  assert.throws(() => execute([first, { ...second, updatedAt: "2000-01-01T00:00:00.000Z" }]), { code: "STALE_LISTING" });
  const result = execute([start(), second, { ...first, archived: true }]);
  assert.deepEqual(result.deleteIds, [first.id, second.id]);
});

test("batch archive and restore keep each listing's history and recheck assignees", () => {
  const items = [start(), start({ address: "42 Maple Lane", assigneeId: writer.id })];
  const targets = (rows: Listing[]) => rows.map(({ id, version, updatedAt }) => ({ id, version, updatedAt }));
  const archive: ListingBatch = { type: "batch", action: "archive", listings: targets(items) };
  const { changes } = planListingBatch(archive, items, actor, people);
  assert(changes);
  assert.equal(changes.length, 2);
  assert(changes.every(({ listing, event }) => listing.archived && listing.version === 2 && event.actorId === actor.id));
  const archived = changes.map(item => item.listing);
  const restore: ListingBatch = { type: "batch", action: "restore", listings: targets(archived) };
  const restored = planListingBatch(restore, archived, actor, [actor]).changes;
  assert(restored);
  assert.deepEqual(restored.map(({ listing }) => listing.assigneeId), [actor.id, ""]);
  assert(restored.every(({ listing, event }) => !listing.archived && listing.version === 3 && event.text.startsWith("Restored")));
});

test("table pages, lane limits and overdue totals remain consistent with archived records", () => {
  const { listing } = changeListing(create, undefined, actor, [actor]);
  const query: ListingQuery = { type: "list", view: "table", page: 1, sort: "recent", filter: "all", search: "",
    stage: "", assigneeId: "", today: "2030-04-02" };
  const items: Listing[] = Array.from({ length: pageSize + 4 }, (_, i) => ({
    ...listing, id: "listing-" + i, stage: i % 2 ? "Intake" : "Readiness Review",
    archived: i === 0, followUp: i < 3 ? query.today : "2030-04-03",
  }));
  const first = demoResults(items, [actor], query);
  const last = demoResults(items, [actor], { ...query, page: 2 });
  assert.equal(first.listings.length, pageSize);
  assert.equal(last.listings.length, 3);
  assert.equal(new Set([...first.listings, ...last.listings].map(item => item.id)).size, items.length - 1);
  assert.deepEqual(first.counts, { all: 23, active: 23, due: 2, live: 0, archived: 1, blocked: 0 });
  const pipeline = demoResults(items, [actor], { ...query, view: "pipeline" });
  assert.deepEqual(pipeline.byStage, { Intake: 12, "Readiness Review": 11 });
  assert.equal(pipeline.listings.length, 2 * laneSize);
  assert.ok(pipeline.listings.every(item => !item.archived));
});
