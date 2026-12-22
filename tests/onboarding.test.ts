import assert from "node:assert/strict";
import test from "node:test";
import {
  changeListing, checklist, emptyListing, laneSize, listingInputSchema, listingRequest, pageSize,
  type Listing, type ListingQuery,
} from "../src/lib/onboarding";
import { demoResults } from "../src/lib/onboarding-demo";

const actor = { id: "member", name: "Onboarding member", initials: "OM", color: "#eee" };
const input = { ...emptyListing(actor.id), name: "Garden suite", address: "41 Maple Lane" };
const create = { type: "create", input } as const;

test("intake accepts partial property information and rejects unsafe URLs or forged identities", () => {
  assert.equal(listingRequest.parse(create).type, "create");
  assert.equal(input.propertyType, "Unspecified");
  for (const extra of [
    { id: "forged" }, { actorId: "other" }, { role: "Administrator" }, { archived: false }, { version: 3 },
  ]) {
    assert.equal(listingRequest.safeParse({ ...create, ...extra }).success, false);
    assert.equal(listingRequest.safeParse({ ...create, input: { ...input, ...extra } }).success, false);
  }
  for (const listingUrl of ["javascript:void(0)", "data:text/plain,foo", "https://user:pass@example.org"]) {
    assert.equal(listingInputSchema.safeParse({ ...input, listingUrl }).success, false);
  }
  assert.ok(listingInputSchema.safeParse({ ...input, listingUrl: "https://example.org/listing" }).success);
});

test("going live requires all distinct valid checks, a current assignee and no blocker", () => {
  const checks = checklist.map(item => item.id);
  const live = { ...input, stage: "Live" as const, checklist: checks };
  assert.ok(listingInputSchema.safeParse(live).success);
  for (const override of [
    { checklist: checks.slice(1) }, { checklist: [...checks.slice(1), checks[1]] },
    { checklist: [...checks.slice(1), "unknown"] }, { blocker: "Pending approval" }, { assigneeId: "" },
  ]) assert.equal(listingInputSchema.safeParse({ ...live, ...override }).success, false);
  assert.throws(() => changeListing({ ...create, input: live }, undefined, actor, []), { code: "INVALID_ASSIGNEE" });
});

test("a concurrent contact log preserves a pending edit and a later stale edit is rejected", () => {
  const { listing } = changeListing(create, undefined, actor, [actor]);
  const log = changeListing({ type: "log", id: listing.id, kind: "Email", text: "Confirmed." }, listing, actor, [actor]);
  assert.equal(log.listing.version, listing.version);
  const update = { type: "update" as const, id: listing.id, version: listing.version, input: { ...input, stage: "Review" as const } };
  const saved = changeListing(update, log.listing, actor, [actor]);
  assert.match(saved.event.text, /Moved from Intake to Review/);
  assert.throws(() => changeListing(update, saved.listing, actor, [actor]), { code: "STALE_LISTING" });
});

test("table pages, lane limits and overdue totals remain consistent with archived records", () => {
  const { listing } = changeListing(create, undefined, actor, [actor]);
  const query: ListingQuery = { type: "list", view: "table", page: 1, sort: "recent", filter: "all", search: "",
    stage: "", assigneeId: "", today: "2030-04-02" };
  const items: Listing[] = Array.from({ length: pageSize + 4 }, (_, i) => ({
    ...listing, id: "listing-" + i, stage: i % 2 ? "Intake" : "Review",
    archived: i === 0, followUp: i < 3 ? query.today : "2030-04-03",
  }));
  const first = demoResults(items, [actor], query);
  const last = demoResults(items, [actor], { ...query, page: 2 });
  assert.equal(first.listings.length, pageSize);
  assert.equal(last.listings.length, 3);
  assert.equal(new Set([...first.listings, ...last.listings].map(item => item.id)).size, items.length - 1);
  assert.deepEqual(first.counts, { all: 23, active: 23, due: 2, live: 0, archived: 1, blocked: 0 });
  const pipeline = demoResults(items, [actor], { ...query, view: "pipeline" });
  assert.deepEqual(pipeline.byStage, { Intake: 12, Review: 11 });
  assert.equal(pipeline.listings.length, 2 * laneSize);
  assert.ok(pipeline.listings.every(item => !item.archived));
});
