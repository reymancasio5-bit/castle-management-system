import { z } from "zod";
import { attachmentLinkSchema, CastleError } from "./domain";
import { listingFileSchema, listingUploadCount } from "./listing-files";
import { checkRestoredListing } from "./member-transfer";
import { activeChecks, businessDate, checklist, deadline, defaultPlan, guidebookVerification, isWaiting, issueBlocker, lead, onboardingToday,
  outstanding, phaseOwner, phases, planSchema, reviewerId, stages } from "./onboarding-plan";

export { checklist, stages };
export const salesRepresentatives = ["Yilin", "Evan", "Charles", "Ami", "Other"] as const;
export const propertyTypes = ["Unspecified", "Apartment", "House", "Condo", "Townhouse", "Villa", "Cabin", "Room", "Other"] as const;
export const channels = ["Airbnb", "Vrbo", "Booking.com", "Direct", "Other"] as const;
export const contactKinds = ["Note", "Call", "Email", "Meeting"] as const;
export type Stage = typeof stages[number];
export type Channel = typeof channels[number];
export type PropertyType = typeof propertyTypes[number];
export type ContactKind = typeof contactKinds[number];

const id = z.string().trim().min(1).max(120);
const text = (length = 180) => z.string().trim().max(length);
const date = z.union([z.literal(""), z.iso.date()]);
const version = z.number().int().positive();
const fields = z.strictObject({
  name: text().min(1, "Enter a listing name."),
  address: text(320).min(1, "Enter the property address."),
  propertyType: z.enum(propertyTypes),
  bedrooms: z.number().int().min(0).max(100).nullable(),
  bathrooms: z.number().min(0).max(100).multipleOf(0.5).nullable(),
  guests: z.number().int().min(1).max(1000).nullable(),
  contactName: text(), contactEmail: text(254).refine(value => !value || z.email().safeParse(value).success, "Enter a valid email."),
  contactPhone: text(50), channels: z.array(z.enum(channels)).max(channels.length)
    .refine(items => new Set(items).size === items.length, "Choose each channel once."),
  assigneeId: text(120), targetDate: date, stage: z.enum(stages),
  salesRepresentative: z.enum(salesRepresentatives).optional(),
  plan: planSchema,
  nextStep: text(1000), followUp: date, blocker: text(1000),
  listingUrl: text(2048).refine(value => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
    } catch { return false; }
  }, "Enter an HTTP or HTTPS link without login details."),
  notes: text(4000).default(""),
  attachmentLinks: z.array(attachmentLinkSchema).max(listingUploadCount).optional(),
  checklist: z.array(z.string().max(64)).max(checklist.length).refine(items =>
    new Set(items).size === items.length && items.every(item => checklist.some(step => step.id === item)),
  "Select valid checklist items."),
});
const validatedFields = fields.superRefine((input, ctx) => {
  const { plan } = input;
  const problem = (message: string, path = "plan") => ctx.addIssue({ code: "custom", path: [path], message });
  if (plan.prepDeadline && (plan.prepDeadline < businessDate(plan.start, 1) || businessDate(plan.prepDeadline) !== plan.prepDeadline))
    problem("Choose a business day on or after the start of preparation.");
  if (new Set(plan.issues.map(i => i.id)).size !== plan.issues.length) problem("Each report must have its own ID.");
  for (const issue of plan.issues) {
    if (issue.status === "Approved after launch" && issue.severity !== "Minor") problem("Only minor issues can be approved for post-launch work.");
  }
  for (const [key, task] of Object.entries(plan.tasks)) {
    if ((task.status === "Completed") !== input.checklist.includes(key)) problem("Task status and checklist must agree.");
    if (isWaiting(task.status) && (!task.reason || !task.expected || !task.followUp))
      problem("Enter a waiting reason, expected completion date and next follow-up date.");
    if (task.status === "On Hold" && !task.reason) problem("Record the hold approval and reason.");
  }
  if (input.stage !== "Live") return;
  if (input.blocker) ctx.addIssue({ code: "custom", path: ["blocker"], message: "Resolve the blocker before going live." });
  if (!plan.priorHandover && activeChecks(plan).some(step => !input.checklist.includes(step.id))) problem("Complete the launch checklist before going live.", "checklist");
  if (plan.correction) problem("Resubmit the corrected listing for verification.");
  const blocked = issueBlocker(plan);
  if (blocked) problem(blocked);
  if (plan.licence === "Submitted" && !plan.licenceFollowUp) problem("Schedule a follow-up for the pending STR licence.");
});
const specialistRequired = { message: "Assign an onboarding specialist.", path: ["assigneeId"] };
export const listingInputSchema = validatedFields.refine(input => !!input.assigneeId, specialistRequired);
// Unassigned listings can be edited at Intake until the team chooses a specialist.
export const listingUpdateSchema = validatedFields.refine(input => input.stage === "Intake" || !!input.assigneeId, specialistRequired);
export type ListingInput = z.infer<typeof listingInputSchema>;
export function emptyListing(assigneeId: string): ListingInput {
  return {
    name: "", address: "", contactName: "", contactEmail: "", contactPhone: "", listingUrl: "", notes: "",
    propertyType: "Unspecified", bedrooms: null, bathrooms: null, guests: null, channels: [],
    stage: "Intake", assigneeId, targetDate: "", nextStep: "", followUp: "", blocker: "", checklist: [], plan: defaultPlan(),
  };
}
export function listingInput(listing: Listing): ListingInput {
  return fields.strip().parse(listing);
}
const savedListing = fields.extend({
  id, version, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), archived: z.boolean(),
  lastContact: date.optional(), prepStarted: date.optional(), approvedOn: date.optional(), taskUpdates: z.record(id, date).optional(),
  nextFollowUp: date.optional(),
});
export type Listing = z.infer<typeof savedListing>;
// Document links belong to the first detail page alongside the uploaded files.
export function listingSummary(listing: Listing) {
  const summary = { ...listing };
  delete summary.attachmentLinks;
  return summary;
}
const oldStages: Record<string, Stage> = {
  "Collecting details": "Listing Preparation", "Listing setup": "Listing Creation", Review: "Listing Verification",
};
const retiredChecks = ["notifyAM", "readiness"];
export const listingSchema = z.preprocess(value => {
  if (!value || typeof value !== "object") return value;
  // Normalize stored records only. New writes still require current task IDs.
  const previous = { ...value } as Partial<Listing>;
  if (Array.isArray(previous.checklist)) {
    previous.checklist = previous.checklist.filter(id => !retiredChecks.includes(id));
    // Live checklists are locked. Never invent a specialist sign-off for a past handover.
    if (previous.stage === "Live" && previous.plan && !previous.checklist.includes(guidebookVerification))
      previous.plan = { ...previous.plan, priorHandover: true };
  }
  const updates = previous.taskUpdates;
  if (updates && retiredChecks.some(id => Object.hasOwn(updates, id))) {
    previous.taskUpdates = { ...updates };
    for (const id of retiredChecks) delete previous.taskUpdates[id];
  }
  const tasks = previous.plan?.tasks;
  const retired = tasks && retiredChecks.some(id => Object.hasOwn(tasks, id));
  if (previous.plan && retired) {
    previous.plan = { ...previous.plan, tasks: { ...tasks } };
    for (const id of retiredChecks) delete previous.plan.tasks[id];
  }
  if ("plan" in previous) return previous;
  const created = new Date(previous.createdAt ?? "");
  const plan = defaultPlan(Number.isNaN(created.getTime()) ? onboardingToday() : onboardingToday(created));
  if (previous.stage === "Live") plan.priorHandover = true;
  return { ...previous, stage: oldStages[previous.stage ?? ""] ?? previous.stage, plan };
}, savedListing).transform(listing => {
  // Previously cached dates can refer to retired or hidden tasks.
  if (listing.nextFollowUp) listing.nextFollowUp = nextFollowUp(listing);
  return listing;
});
export const eventSchema = z.strictObject({
  id, actorId: id, actorName: text(), createdAt: z.iso.datetime(),
  kind: z.enum([...contactKinds, "Activity"]), text: text(4000).min(1),
});
export type ListingEvent = z.infer<typeof eventSchema>;
export const teamMemberSchema = z.object({ id, name: text(), initials: z.string(), color: z.string(),
  role: z.enum(["Administrator", "Manager", "Employee"]).optional() });
export type TeamMember = z.infer<typeof teamMemberSchema>;
type ListingActor = Pick<TeamMember, "id" | "name" | "role">;
export const airtableActor = { id: "airtable", name: "Airtable" } as const;

export const filters = ["all", "active", "due", "blocked", "live", "archived"] as const;
export const sorts = ["recent", "launch", "followUp", "name"] as const;
export const pageSize = 20;
export const laneSize = 8;
export const eventPageSize = 20;
export const listingRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("list"), view: z.enum(["table", "pipeline"]), filter: z.enum(filters),
    today: z.iso.date(), page: z.number().int().min(1).max(1_000_000), sort: z.enum(sorts),
    search: text(180), assigneeId: text(120), stage: z.union([z.literal(""), z.enum(stages)]),
  }),
  z.strictObject({ type: z.literal("detail"), id, before: id.optional() }),
  z.strictObject({ type: z.literal("create"), input: listingInputSchema }),
  z.strictObject({ type: z.literal("update"), id, version, input: listingUpdateSchema }),
  z.strictObject({ type: z.literal("archive"), id, version, archived: z.boolean() }),
  z.strictObject({
    type: z.literal("batch"), action: z.enum(["archive", "restore", "delete"]),
    listings: z.array(z.strictObject({ id, version, updatedAt: z.iso.datetime() })).min(1).max(pageSize)
      .refine(items => new Set(items.map(item => item.id)).size === items.length, "Select each listing once."),
  }),
  z.strictObject({ type: z.literal("log"), id, kind: z.enum(contactKinds), text: text(4000).min(1, "Enter an update.") }),
]);
export type ListingRequest = z.infer<typeof listingRequest>;
export type ListingQuery = Extract<ListingRequest, {type:"list"}>;
export type ListingBatch = Extract<ListingRequest, {type:"batch"}>;
export type ListingWrite = Exclude<ListingRequest, {type:"list"|"detail"|"batch"}>;
export const resultsSchema = z.object({
  people: z.array(teamMemberSchema), listings: z.array(listingSchema),
  counts: z.record(z.enum(filters), z.number().nonnegative()),
  byStage: z.partialRecord(z.enum(stages), z.number().nonnegative()),
});
export const detailSchema = z.object({
  listing: listingSchema, events: z.array(eventSchema), more: z.boolean(),
  files: z.array(listingFileSchema),
});
export type Results = z.infer<typeof resultsSchema>;
export type Detail = z.infer<typeof detailSchema>;
export function nextFollowUp(item: ListingInput) {
  const { plan } = item;
  const dates = [item.followUp, plan.licence === "Submitted" ? plan.licenceFollowUp : ""];
  for (const step of activeChecks(plan)) {
    const task = plan.tasks[step.id];
    if (task && isWaiting(task.status)) dates.push(task.followUp);
  }
  return dates.filter(Boolean).sort()[0] ?? "";
}
export function followUpDue(item: Listing, today: string) {
  const next = nextFollowUp(item);
  return item.stage !== "Live" && !!next && next <= today;
}
export function missingListing() {
  return new CastleError("This listing could not be found.", "NOT_FOUND", 404);
}

// Check the entire selection before writing. Notes and files change updatedAt
// without incrementing the editable version.
export function planListingBatch(command: ListingBatch, listings: Listing[], actor: TeamMember, people: TeamMember[]) {
  const current = new Map(listings.map(item => [item.id, item]));
  const selected = command.listings.map(({ id, version, updatedAt }) => {
    const item = current.get(id);
    if (!item) throw missingListing();
    if (version !== item.version || updatedAt !== item.updatedAt) {
      throw new CastleError("A selected listing changed. Review your selection and try again.", "STALE_LISTING", 409);
    }
    return item;
  });
  if (command.action === "delete") return { deleteIds: selected.map(item => item.id) };
  const archived = command.action === "archive";
  return { changes: selected.map(item => changeListing({
    type: "archive", id: item.id, version: item.version, archived,
  }, item, actor, people)) };
}

function advancePlan(input: ListingInput, previous: Listing | undefined, actor: ListingActor, people: TeamMember[]) {
  const { plan } = input;
  const old = previous?.plan;
  const today = onboardingToday();
  const before = previous ? stages.indexOf(previous.stage) : 0;
  const approving = input.checklist.includes("approval") && !previous?.checklist.includes("approval");
  // Approval starts same-day handover, even when verification finishes ahead of schedule.
  if (approving && input.stage === "Listing Verification") input.stage = "Go-Live & Handover";
  const after = stages.indexOf(input.stage);
  const isLead = lead(people)?.id === actor.id;
  const fail = (message: string): never => { throw new CastleError(message, "INVALID_PLAN", 400); };
  const forbid = (message: string): never => { throw new CastleError(message, "FORBIDDEN", 403); };
  const active = (id: string) => people.some(person => person.id === id);
  if (plan.priorHandover && !old?.priorHandover) fail("A historical handover cannot be added to a new listing.");
  if (input.stage !== "Live") delete plan.priorHandover;
  if ((old?.reviewerId ?? "") !== plan.reviewerId && actor.role !== "Administrator")
    forbid("Only an administrator can designate a reviewer.");
  if (plan.checkpoints.includes(7) && !old?.checkpoints.includes(7) && !plan.extension &&
      !plan.issues.some(outstanding) && activeChecks(plan).some(step => step.phase === 1 && !input.checklist.includes(step.id)))
    fail("Report the outstanding preparation work or request a deadline extension before confirming Day 7.");
  if ((old?.prepDeadline ?? "") !== plan.prepDeadline && !isLead)
    forbid("Only the onboarding lead can change the preparation deadline.");
  if (old && before > 0 && plan.start !== old.start && !isLead)
    forbid("Only the onboarding lead can correct the start date after intake.");
  if (old && plan.prepDeadline !== old.prepDeadline && input.targetDate === deadline(old, 5))
    input.targetDate = deadline(plan, 5);
  for (const key of ["listingOwnerId", "reviewerId"] as const) {
    if (plan[key] && plan[key] !== old?.[key] && !active(plan[key])) fail("Choose a current onboarding team member.");
  }
  if (old?.issues.some(issue => !plan.issues.some(next => next.id === issue.id)))
    fail("Close existing issue reports instead of removing them.");
  for (const issue of plan.issues) {
    const prior = old?.issues.find(i => i.id === issue.id);
    if (outstanding(issue) && !active(issue.ownerId)) fail("Assign each outstanding issue to an active team member.");
    if (prior?.status !== issue.status && issue.status === "Approved after launch" && !isLead)
      forbid("Only the onboarding lead can approve minor issues for post-launch work.");
    if (issue.status === "Closed" && prior?.status !== "Resolved" && prior?.status !== "Closed")
      fail("Resolve the issue before formally closing it.");
  }
  const taskUpdates = { ...previous?.taskUpdates };
  const reviewer = reviewerId(old ?? plan, people);
  const changed = (id: string) => input.checklist.includes(id) !== !!previous?.checklist.includes(id) ||
    JSON.stringify(plan.tasks[id]) !== JSON.stringify(old?.tasks[id]);
  if (changed(guidebookVerification) &&
      (actor.id !== input.assigneeId || (previous && actor.id !== previous.assigneeId)))
    forbid("Only the assigned onboarding specialist can verify the guidebook.");
  const verificationChanged = checklist.some(s => s.phase === 4 && s.id !== guidebookVerification && changed(s.id));
  if ((verificationChanged || (plan.correction && plan.correction !== old?.correction)) && actor.id !== reviewer)
    forbid("Only the listing reviewer can verify or return a listing.");
  if (verificationChanged && old && old.reviewerId !== plan.reviewerId)
    fail("Save the designated reviewer before verification.");
  if (old?.correction && !plan.correction && after !== 4) fail("Resubmit the corrected listing for verification.");
  if (plan.correction && after > 3) fail("Return the listing to Listing Creation for corrections.");
  for (const step of checklist) {
    const task = plan.tasks[step.id];
    const prior = old?.tasks[step.id];
    if (task && step.id === guidebookVerification) {
      // This check belongs to the listing's specialist, even after reassignment.
      task.ownerId = input.assigneeId;
    } else if (task && isWaiting(task.status)) {
      const owner = prior?.ownerId || phaseOwner(previous ?? input, step.phase, people);
      if (active(owner) && task.ownerId && task.ownerId !== owner) fail("The original assignee remains responsible while waiting.");
      task.ownerId = active(owner) ? owner : input.assigneeId;
    }
    if (task?.ownerId && !active(task.ownerId) && task.ownerId !== prior?.ownerId)
      fail("Choose an active task owner.");
    if (prior?.note !== task?.note && task?.note) taskUpdates[step.id] = today;
  }
  if (approving && !input.checklist.includes(guidebookVerification))
    fail("The onboarding specialist must verify the guidebook before approval.");
  if (approving && (after < 4 || activeChecks(plan).some(s => s.phase <= 4 && !input.checklist.includes(s.id))))
    fail("Finish the listing and verify its content and configuration before approval.");
  if (after > before || approving) {
    const missing = activeChecks(plan).find(s => s.phase < after && !input.checklist.includes(s.id));
    if (missing) fail("Finish " + phases[missing.phase] + " first. " + missing.label + ".");
    if (plan.licence === "To assess") fail("Confirm whether an STR licence is required.");
    if (after >= 2 && plan.licence === "Required") fail("Submit the STR application before readiness review.");
    if (after >= 3 && plan.issues.some(i => i.severity === "Critical" && outstanding(i)))
      fail("Resolve critical issues before the Listing Team takes over.");
    if (after >= 5) {
      const message = issueBlocker(plan);
      if (message) fail(message);
      if (input.blocker) fail("Resolve the blocker before go-live and handover.");
    }
  }
  if (after === 6 && before === 6 && !plan.priorHandover &&
      (plan.licence === "To assess" || plan.licence === "Required")) fail("Confirm the licence status before handover.");
  if (input.checklist.includes("published") && !input.checklist.includes("approval"))
    fail("Verify and approve the listing before publication.");
  const prepStarted = after < 1 ? "" : previous?.prepStarted || (before === 0 ? today : businessDate(plan.start, 1));
  const approvedOn = approving ? today : input.checklist.includes("approval") ? previous?.approvedOn || "" : "";
  return { taskUpdates, prepStarted, approvedOn, lastContact: previous?.lastContact ?? "", nextFollowUp: nextFollowUp(input) };
}

// Shared by demo storage and the authenticated transaction. Clients can submit
// listing fields only. Identity, event content, time and revision come from here.
export function changeListing(command: ListingWrite, previous: Listing | undefined, actor: ListingActor, people: TeamMember[]) {
  if (command.type !== "create") {
    if (!previous || command.id !== previous.id) throw missingListing();
    if ("version" in command && command.version !== previous.version) {
      throw new CastleError("Another teammate updated this listing. Reopen it to review the latest changes.", "STALE_LISTING", 409);
    }
    if (command.type !== "archive" && previous.archived) {
      throw new CastleError("Restore this listing before making changes.", "ARCHIVED", 409);
    }
  }
  const now = new Date().toISOString();
  const event = (text: string, kind: ListingEvent["kind"] = "Activity"): ListingEvent => ({
    id: crypto.randomUUID(), actorId: actor.id, actorName: actor.name, createdAt: now, kind, text,
  });
  if (command.type === "log" && previous) {
    return { listing: { ...previous, updatedAt: now, lastContact: onboardingToday() }, event: event(command.text, command.kind) };
  }
  if (command.type === "archive" && previous) {
    if (previous.archived === command.archived) throw new CastleError("This listing already has that status.", "UNCHANGED", 409);
    const listing = { ...previous, archived: command.archived, version: previous.version + 1, updatedAt: now };
    const activity = event(command.archived ? "Archived the listing" : "Restored the listing");
    if (!command.archived) checkRestoredListing(listing, activity, people);
    return { listing, event: activity };
  }
  if (!("input" in command)) throw missingListing();
  const input = structuredClone(command.input);
  // Keep values omitted by older clients. An explicit empty list removes all links.
  if (input.salesRepresentative === undefined && previous?.salesRepresentative)
    input.salesRepresentative = previous.salesRepresentative;
  if (!input.attachmentLinks && previous?.attachmentLinks) input.attachmentLinks = structuredClone(previous.attachmentLinks);
  const assignee = people.find(person => person.id === input.assigneeId);
  const unassignedIntake = !input.assigneeId && input.stage === "Intake" &&
    (previous ? !previous.assigneeId : actor.id === airtableActor.id);
  if (!assignee && !unassignedIntake) {
    throw new CastleError("Choose a current onboarding team member or administrator.", "INVALID_ASSIGNEE", 400);
  }
  const workflow = advancePlan(input, previous, actor, people);
  input.targetDate ||= deadline(input.plan, 5);
  const listing: Listing = { ...input, id: previous?.id ?? crypto.randomUUID(), version: (previous?.version ?? 0) + 1,
    createdAt: previous?.createdAt ?? now, updatedAt: now, archived: false, ...workflow };
  const changes: string[] = [];
  if (!previous) changes.push("Created listing in " + input.stage);
  else {
    if (previous.stage !== input.stage) changes.push("Moved from " + previous.stage + " to " + input.stage);
    if (previous.blocker !== input.blocker) changes.push(input.blocker ? "Updated blocker" : "Resolved blocker");
    if (previous.followUp !== input.followUp || previous.nextStep !== input.nextStep) changes.push("Updated follow-up");
    if (previous.targetDate !== input.targetDate) changes.push("Changed target launch");
    if (previous.notes !== input.notes) changes.push(input.notes ? "Updated property notes" : "Cleared property notes");
    if (previous.plan.prepDeadline !== input.plan.prepDeadline) changes.push("Changed preparation deadline");
    if (previous.plan.extension !== input.plan.extension) changes.push(input.plan.extension ? "Requested preparation extension" : "Reviewed extension request");
    if (previous.plan.correction !== input.plan.correction) changes.push(input.plan.correction ? "Returned for correction" : "Resubmitted for verification");
    for (const day of input.plan.checkpoints) if (!previous.plan.checkpoints.includes(day)) changes.push("Confirmed preparation day " + day);
    for (const issue of input.plan.issues) {
      const old = previous.plan.issues.find(i => i.id === issue.id);
      if (JSON.stringify(old) !== JSON.stringify(issue)) changes.push(issue.severity + " issue · " + issue.status + " · " + issue.cause.slice(0, 80));
    }
    for (const step of checklist) {
      const done = input.checklist.includes(step.id);
      if (done !== previous.checklist.includes(step.id)) changes.push((done ? "Completed " : "Reopened ") + step.label);
      else if (JSON.stringify(input.plan.tasks[step.id]) !== JSON.stringify(previous.plan.tasks[step.id]))
        changes.push(step.label + " · " + (input.plan.tasks[step.id]?.status ?? "Not Started"));
    }
  }
  if (JSON.stringify(previous?.attachmentLinks ?? []) !== JSON.stringify(input.attachmentLinks ?? []))
    changes.push("Updated attachment links");
  if (input.salesRepresentative && input.salesRepresentative !== previous?.salesRepresentative)
    changes.push("Set sales representative to " + input.salesRepresentative);
  if ((previous?.assigneeId ?? "") !== input.assigneeId) changes.push(assignee ? "Assigned to " + assignee.name : "Removed assignment");
  return { listing, event: event(changes.join(" · ").slice(0, 4000) || "Updated listing details") };
}
