import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { airtableSource } from "../src/lib/airtable-intake";
import type { N8nCommand, N8nSettings } from "../src/lib/n8n";
import { listingInput, type Detail, type Listing, type ListingInput, type Results } from "../src/lib/onboarding";

// Use the disposable server's normal session and onboarding routes for all assertions.
export async function verifyIntake({ origin, admin, member, ownerId, assigneeId, rejected, setEligible, list, detail, update, remove }: {
  origin: string; admin: string; member: string; ownerId: string; assigneeId: string;
  rejected: (response: Response, status: number) => Promise<void>;
  setEligible: (enabled: boolean) => Promise<unknown>;
  list: (assigneeId?: string) => Promise<Results>;
  detail: (id: string) => Promise<Detail>;
  update: (listing: Listing, input: ListingInput) => Promise<Detail>;
  remove: (listing: Listing) => Promise<unknown>;
}) {
  const settings = (cookie: string, command?: unknown, overrides = {}) => fetch(origin + "/api/integrations/n8n", {
    method: command ? "POST" : "GET", redirect: "error", body: JSON.stringify(command),
    headers: { origin, cookie, "X-Castle-Request": "workspace", "Content-Type": "application/json", ...overrides },
  });
  async function configure(command?: N8nCommand): Promise<N8nSettings> {
    const response = await settings(admin, command);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    const data = await response.json();
    if (!command || command.type === "disconnect") {
      assert.deepEqual(Object.keys(data).sort(), ["configured", "lastReceivedAt"]);
    }
    return data;
  }
  const property = {
    name: "Cedar cottage", address: "280 Test Avenue, Unit 9", contactName: "Test Owner",
    contactPhone: "416-555-0100", contactEmail: "owner@example.org",
    propertyType: "House", bedrooms: 3, bathrooms: 1.5, guests: 6,
  };
  const recordId = () => "rec" + randomBytes(7).toString("hex");
  const record = { ...airtableSource, recordId: recordId(), ...property };
  const deliver = (key?: string, changes = {}) => {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (key) headers.set("X-Castle-Webhook-Key", key);
    return fetch(origin + "/api/webhooks/airtable", {
      method: "POST", redirect: "error", body: JSON.stringify({ ...record, ...changes }), headers,
    });
  };

  const connect = { type: "connect" } as const;
  await rejected(await settings(""), 401);
  await rejected(await settings(member), 403);
  await rejected(await settings(member, connect), 403);
  await rejected(await settings(admin, connect, { origin: "https://other.example" }), 403);
  await rejected(await settings(admin, connect, { "X-Castle-Request": "" }), 403);
  await rejected(await settings(admin, { ...connect, assigneeId: ownerId }), 400);
  assert.deepEqual(await configure(), { configured: false, lastReceivedAt: null });

  const initial = await configure(connect);
  assert(initial.configured && typeof initial.key === "string" && initial.key.length >= 32);
  assert(!("assigneeId" in initial) && !("people" in initial));
  await rejected(await settings(member, { type: "rotate" }), 403);
  await rejected(await settings(admin, { type: "assign", assigneeId: ownerId }), 400);
  await rejected(await settings(admin, { type: "rotate", assigneeId: ownerId }), 400);
  const { key } = await configure({ type: "rotate" });
  assert(typeof key === "string" && key.length >= 32 && key !== initial.key);
  await rejected(await deliver(), 401);
  await rejected(await deliver(initial.key), 401);
  await rejected(await deliver(randomBytes(32).toString("hex")), 401);
  for (const invalid of [
    { baseId: "app00000000000000" }, { tableId: "tbl00000000000000" }, { recordId: "invalid" },
    { address: "  " }, { stage: "Live" }, { assigneeId: ownerId }, { credentials: "unrelated field" },
  ]) await rejected(await deliver(key, invalid), 400);
  assert.deepEqual(await configure(), { configured: true, lastReceivedAt: null });
  assert.equal((await list()).counts.all, 0);

  // A simultaneous retry must commit one listing, one activity and one receipt.
  const deliveries = await Promise.all([deliver(key), deliver(key)]);
  assert.deepEqual(deliveries.map(r => r.status).sort(), [200, 201]);
  for (const response of deliveries) {
    assert.deepEqual(await response.json(), { status: response.status === 201 ? "created" : "duplicate" });
  }
  const status = await configure();
  assert(status.lastReceivedAt && Number.isFinite(Date.parse(status.lastReceivedAt)));
  assert(!("key" in status) && !JSON.stringify(status).includes(key));
  const { listings, counts } = await list();
  assert.equal(counts.all, 1);
  const saved = await detail(listings[0].id);
  assert.equal(saved.listing.stage, "Intake");
  assert.equal(saved.listing.assigneeId, "");
  assert.deepEqual((await list("unassigned")).listings.map(row => row.id), [saved.listing.id]);
  for (const field of Object.keys(property) as (keyof typeof property)[]) {
    assert.equal(saved.listing[field], property[field]);
  }
  assert.equal(saved.events.length, 1);
  assert.equal(saved.events[0].actorId, "airtable");
  assert.equal(saved.events[0].actorName, "Airtable");
  assert.match(saved.events[0].text, /Airtable/i);
  assert(!JSON.stringify(saved).includes(key));

  // Intake stays editable before a specialist is chosen on the Onboarding page.
  const edited = await update(saved.listing, { ...listingInput(saved.listing), notes: "Confirm parking with owner." });
  assert.equal(edited.listing.stage, "Intake");
  assert.equal(edited.listing.assigneeId, "");
  assert.equal(edited.listing.notes, "Confirm parking with owner.");
  assert.deepEqual(await detail(saved.listing.id), edited);
  await setEligible(true);
  const assigned = await update(edited.listing, { ...listingInput(edited.listing), assigneeId });
  assert.equal(assigned.listing.assigneeId, assigneeId);
  assert.equal(assigned.listing.stage, "Intake");
  assert.deepEqual((await list("unassigned")).listings, []);
  assert.deepEqual((await list(assigneeId)).listings.map(row => row.id), [saved.listing.id]);
  const retry = await deliver(key, { name: "Changed title", address: "18 Another Street" });
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { status: "duplicate" });

  // A different Airtable record at the exact same address is a separate listing.
  const second = await deliver(key, { recordId: recordId() });
  assert.equal(second.status, 201);
  assert.deepEqual(await second.json(), { status: "created" });
  const shared = await list();
  assert.equal(shared.counts.all, 2);
  const other = shared.listings.find(row => row.id !== saved.listing.id);
  assert(other);
  assert.equal(other.address, property.address);
  assert.equal(other.assigneeId, "");
  assert.deepEqual(await detail(saved.listing.id), assigned);
  await remove(assigned.listing);
  const replay = await deliver(key);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { status: "duplicate" });
  assert.deepEqual((await list()).listings.map(row => row.id), [other.id]);
  await remove(other);

  await setEligible(false);
  assert.equal((await configure({ type: "disconnect" })).configured, false);
  await rejected(await deliver(key, { recordId: recordId() }), 401);
  const remaining = await list();
  assert.equal(remaining.counts.all + remaining.counts.archived, 0);
  console.log("Airtable intake permissions, key rotation, unassigned edits, manual assignment, shared addresses and record ID deduplication passed.");
}
