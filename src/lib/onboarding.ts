import { z } from "zod";
import { CastleError } from "./domain";
import { listingFileSchema } from "./listing-files";

export const stages = ["Intake", "Collecting details", "Listing setup", "Review", "Live"] as const;
export const propertyTypes = ["Unspecified", "Apartment", "House", "Condo", "Townhouse", "Villa", "Cabin", "Room", "Other"] as const;
export const channels = ["Airbnb", "Vrbo", "Booking.com", "Direct", "Other"] as const;
export const contactKinds = ["Note", "Call", "Email", "Meeting"] as const;
export const checklist = [
  { id: "agreement", label: "Confirm owner agreement and contact details" },
  { id: "property", label: "Verify address, amenities and sleeping arrangements" },
  { id: "photos", label: "Approve listing copy and photography" },
  { id: "operations", label: "Confirm check-in, cleaning and turnover procedures" },
  { id: "rates", label: "Review rates, availability and house rules" },
  { id: "channels", label: "Connect channels and test calendar sync" },
  { id: "approval", label: "Complete final review and approve launch" },
] as const;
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
  address: text(320).min(1, "Enter the full property address, including unit number."),
  propertyType: z.enum(propertyTypes),
  bedrooms: z.number().int().min(0).max(100).nullable(),
  bathrooms: z.number().min(0).max(100).multipleOf(0.5).nullable(),
  guests: z.number().int().min(1).max(1000).nullable(),
  contactName: text(), contactEmail: text(254).refine(value => !value || z.email().safeParse(value).success, "Enter a valid email."),
  contactPhone: text(50), channels: z.array(z.enum(channels)).max(channels.length)
    .refine(items => new Set(items).size === items.length, "Choose each channel once."),
  assigneeId: text(120), targetDate: date, stage: z.enum(stages),
  nextStep: text(1000), followUp: date, blocker: text(1000),
  listingUrl: text(2048).refine(value => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
    } catch { return false; }
  }, "Enter an HTTP or HTTPS link without login details."),
  checklist: z.array(z.string().max(64)).max(checklist.length).refine(items =>
    new Set(items).size === items.length && items.every(item => checklist.some(step => step.id === item)),
  "Select valid checklist items."),
});
export const listingInputSchema = fields.superRefine((input, ctx) => {
  if (input.stage !== "Live") return;
  if (input.blocker) ctx.addIssue({ code: "custom", path: ["blocker"], message: "Resolve the blocker before going live." });
  if (!input.assigneeId) ctx.addIssue({ code: "custom", path: ["assigneeId"], message: "Assign a teammate before going live." });
  if (input.checklist.length !== checklist.length) ctx.addIssue({ code: "custom", path: ["checklist"], message: "Complete the launch checklist before going live." });
});
export type ListingInput = z.infer<typeof listingInputSchema>;
export function emptyListing(assigneeId: string): ListingInput {
  return {
    name: "", address: "", contactName: "", contactEmail: "", contactPhone: "", listingUrl: "",
    propertyType: "Unspecified", bedrooms: null, bathrooms: null, guests: null, channels: [],
    stage: "Intake", assigneeId, targetDate: "", nextStep: "", followUp: "", blocker: "", checklist: [],
  };
}
export function listingInput(listing: Listing): ListingInput {
  return fields.strip().parse(listing);
}
export const listingSchema = fields.extend({
  id, version, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), archived: z.boolean(),
});
export type Listing = z.infer<typeof listingSchema>;
export const eventSchema = z.strictObject({
  id, actorId: id, actorName: text(), createdAt: z.iso.datetime(),
  kind: z.enum([...contactKinds, "Activity"]), text: text(4000).min(1),
});
export type ListingEvent = z.infer<typeof eventSchema>;
export const teamMemberSchema = z.object({ id, name: text(), initials: z.string(), color: z.string() });
export type TeamMember = z.infer<typeof teamMemberSchema>;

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
  z.strictObject({ type: z.literal("update"), id, version, input: listingInputSchema }),
  z.strictObject({ type: z.literal("archive"), id, version, archived: z.boolean() }),
  z.strictObject({ type: z.literal("log"), id, kind: z.enum(contactKinds), text: text(4000).min(1, "Enter an update.") }),
]);
export type ListingRequest = z.infer<typeof listingRequest>;
export type ListingQuery = Extract<ListingRequest, {type:"list"}>;
export type ListingWrite = Exclude<ListingRequest, {type:"list"|"detail"}>;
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
export function followUpDue(item: Listing, today: string) {
  return item.stage !== "Live" && !!item.followUp && item.followUp <= today;
}
export function duplicateAddress() {
  return new CastleError("An active listing already uses this address. Open it or include the unit number.", "DUPLICATE_ADDRESS", 409);
}
export function missingListing() {
  return new CastleError("This listing could not be found.", "NOT_FOUND", 404);
}

// Shared by demo storage and the authenticated transaction. Clients can submit
// listing fields only. Identity, event content, time and revision come from here.
export function changeListing(command: ListingWrite, previous: Listing | undefined, actor: TeamMember, people: TeamMember[]) {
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
    return { listing: { ...previous, updatedAt: now }, event: event(command.text, command.kind) };
  }
  if (command.type === "archive" && previous) {
    if (previous.archived === command.archived) throw new CastleError("This listing already has that status.", "UNCHANGED", 409);
    return { listing: { ...previous, archived: command.archived, version: previous.version + 1, updatedAt: now },
      event: event(command.archived ? "Archived the listing" : "Restored the listing") };
  }
  if (!("input" in command)) throw missingListing();
  const input = command.input;
  const assignee = people.find(person => person.id === input.assigneeId);
  if (input.assigneeId && !assignee) throw new CastleError("Choose a current onboarding team member or administrator.", "INVALID_ASSIGNEE", 400);
  const listing: Listing = { ...input, id: previous?.id ?? crypto.randomUUID(), version: (previous?.version ?? 0) + 1,
    createdAt: previous?.createdAt ?? now, updatedAt: now, archived: false };
  const changes: string[] = [];
  if (!previous) changes.push("Created listing in " + input.stage);
  else {
    if (previous.stage !== input.stage) changes.push("Moved from " + previous.stage + " to " + input.stage);
    if (previous.blocker !== input.blocker) changes.push(input.blocker ? "Updated blocker" : "Resolved blocker");
    if (previous.followUp !== input.followUp || previous.nextStep !== input.nextStep) changes.push("Updated follow-up");
    if (previous.targetDate !== input.targetDate) changes.push("Changed target launch");
    for (const step of checklist) {
      const done = input.checklist.includes(step.id);
      if (done !== previous.checklist.includes(step.id)) changes.push((done ? "Completed " : "Reopened ") + step.label);
    }
  }
  if ((previous?.assigneeId ?? "") !== input.assigneeId) changes.push(assignee ? "Assigned to " + assignee.name : "Removed assignment");
  return { listing, event: event(changes.join(" · ") || "Updated listing details") };
}
