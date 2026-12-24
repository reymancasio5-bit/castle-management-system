import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { airtableSource } from "../src/lib/airtable-intake";
import type { N8nCommand, N8nSettings } from "../src/lib/n8n";
import type { Detail, Listing, Results } from "../src/lib/onboarding";

// Use the disposable server's normal session and onboarding routes for all assertions.
export async function verifyIntake({ origin, admin, member, ownerId, assigneeId, rejected, setEligible, list, detail, remove }: {
  origin: string; admin: string; member: string; ownerId: string; assigneeId: string;
  rejected: (response: Response, status: number) => Promise<void>;
  setEligible: (enabled: boolean) => Promise<unknown>;
  list: () => Promise<Results>;
  detail: (id: string) => Promise<Detail>;
  remove: (listing: Listing) => Promise<unknown>;
}) {
  const settings = (cookie: string, command?: N8nCommand, overrides = {}) => fetch(origin + "/api/integrations/n8n", {
    method: command ? "POST" : "GET", redirect: "error", body: JSON.stringify(command),
    headers: { origin, cookie, "X-Castle-Request": "workspace", "Content-Type": "application/json", ...overrides },
  });
  async function configure(command?: N8nCommand): Promise<N8nSettings> {
    const response = await settings(admin, command);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    return response.json();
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

  const connect = { type: "connect", assigneeId: ownerId } as const;
  await rejected(await settings(""), 401);
  await rejected(await settings(member), 403);
  await rejected(await settings(member, connect), 403);
  await rejected(await settings(admin, connect, { origin: "https://other.example" }), 403);
  await rejected(await settings(admin, connect, { "X-Castle-Request": "" }), 403);
  assert.equal((await configure()).configured, false);

  await setEligible(true);
  const initial = await configure(connect);
  assert(initial.configured && typeof initial.key === "string" && initial.key.length >= 32);
  await rejected(await settings(member, { type: "rotate", assigneeId }), 403);
  const assignment = await configure({ type: "assign", assigneeId });
  assert.equal(assignment.assigneeId, assigneeId);
  assert(!("key" in assignment) && !JSON.stringify(assignment).includes(initial.key));
  const { key } = await configure({ type: "rotate", assigneeId });
  assert(typeof key === "string" && key.length >= 32 && key !== initial.key);
  await rejected(await deliver(), 401);
  await rejected(await deliver(initial.key), 401);
  await rejected(await deliver(randomBytes(32).toString("hex")), 401);
  for (const invalid of [
    { baseId: "app00000000000000" }, { tableId: "tbl00000000000000" }, { recordId: "invalid" },
    { address: "  " }, { stage: "Live" }, { assigneeId: ownerId }, { credentials: "unrelated field" },
  ]) await rejected(await deliver(key, invalid), 400);
  assert.equal((await configure()).lastReceivedAt, null);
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
  assert.equal(saved.listing.assigneeId, assigneeId);
  for (const field of Object.keys(property) as (keyof typeof property)[]) {
    assert.equal(saved.listing[field], property[field]);
  }
  assert.equal(saved.events.length, 1);
  assert.equal(saved.events[0].actorId, assigneeId);
  assert.match(saved.events[0].text, /Airtable/i);
  assert(!JSON.stringify(saved).includes(key));
  const retry = await deliver(key, { name: "Changed title", address: "18 Another Street" });
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { status: "duplicate" });
  await rejected(await deliver(key, { recordId: recordId(), address: "280 TEST   Avenue, Unit 9" }), 409);
  assert.deepEqual(await detail(saved.listing.id), saved);
  await remove(saved.listing);
  const replay = await deliver(key);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { status: "duplicate" });

  await setEligible(false);
  await rejected(await deliver(key, { recordId: recordId() }), 409);
  assert.equal((await configure({ type: "disconnect" })).configured, false);
  await rejected(await deliver(key, { recordId: recordId() }), 401);
  const remaining = await list();
  assert.equal(remaining.counts.all + remaining.counts.archived, 0);
  console.log("Airtable intake permissions, key rotation, assignment, deduplication and disconnection passed.");
}
