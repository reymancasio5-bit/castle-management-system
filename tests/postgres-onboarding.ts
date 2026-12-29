import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import type { Command, Workspace } from "../src/lib/domain";
import { alertResponse } from "../src/lib/listing-alert-reads";
import {
  detailSchema, emptyListing, resultsSchema, type Listing, type ListingBatch, type ListingQuery, type ListingRequest,
} from "../src/lib/onboarding";
import { listingAlerts } from "../src/lib/onboarding-alerts";
import { blankTask, businessDate, onboardingToday } from "../src/lib/onboarding-plan";
import { ONBOARDING_TEAM } from "../src/lib/teams";
import { verifyIntake } from "./postgres-intake";

type Upload = Extract<ListingRequest, { type: "create" | "update" }> | { type: "attach"; id: string };
function batch(action: ListingBatch["action"], listings: Listing[]): ListingBatch {
  return { type: "batch", action, listings: listings.map(({ id, version, updatedAt }) => ({ id, version, updatedAt })) };
}

function fileRequests(origin: string) {
  const url = origin + "/api/onboarding/files";
  const headers = (cookie: string) => ({ origin, cookie, "X-Castle-Request": "workspace" });
  return {
    upload(cookie: string, command: Upload, files: File[], overrides = {}) {
      const body = new FormData();
      body.set("command", JSON.stringify(command));
      for (const file of files) body.append("files", file);
      return fetch(url, { method: "POST", body, headers: { ...headers(cookie), ...overrides }, redirect: "error" });
    },
    remove(cookie: string, id: string, fileId: string, overrides = {}) {
      return fetch(url, {
        method: "DELETE", body: JSON.stringify({ id, fileId }), redirect: "error",
        headers: { ...headers(cookie), "Content-Type": "application/json", ...overrides },
      });
    },
    download(cookie: string, id: string, fileId: string) {
      return fetch(url + "?" + new URLSearchParams({ id, fileId }), {
        headers: { cookie }, redirect: "error", cache: "no-store",
      });
    },
  };
}

async function fileResult(response: Response) {
  assert.equal(response.status, 200, `Listing file change returned HTTP ${response.status}`);
  assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
  return detailSchema.parse(await response.json());
}

async function invalidUpload(response: Response) {
  assert([400, 413, 422].includes(response.status), `Expected invalid upload rejection, got HTTP ${response.status}`);
  await response.body?.cancel();
}

async function checkBytes(response: Response, file: File) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
  assert.match(response.headers.get("content-type") ?? "", /^application\/octet-stream/i);
  assert.match(response.headers.get("content-disposition") ?? "", /^attachment\b/i);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(await file.arrayBuffer()));
}

// Called only after the disposable integration server has passed the setup and session checks.
export async function verifyOnboarding({ origin, admin, member, ownerId, visible, workspace, rejected }: {
  origin: string; admin: string; member: string; ownerId: string; visible: Workspace;
  workspace: (cookie: string, command?: Command) => Promise<Workspace>;
  rejected: (response: Response, status: number, code?: string) => Promise<void>;
}) {
  const employee = visible.employees.find(person => person.id === visible.viewerId)!;
  const assign = (team: string) => ({ type: "setMemberTeam", employeeId: employee.id, team } as const);
  const query: ListingQuery = {
    type: "list", view: "table", filter: "all", today: "2030-04-10", page: 1,
    sort: "recent", search: "", assigneeId: "", stage: "",
  };
  const post = (cookie: string, body: ListingRequest | ReturnType<typeof assign>, headers = {}) =>
    fetch(origin + (body.type === "setMemberTeam" ? "/api/commands" : "/api/onboarding"), {
      method: "POST", redirect: "error", body: JSON.stringify(body),
      headers: { origin, cookie, "Content-Type": "application/json", "X-Castle-Request": "workspace", ...headers },
    });
  async function ok(cookie: string, body: ListingRequest) {
    const response = await post(cookie, body);
    assert.equal(response.status, 200, `Onboarding ${body.type} returned HTTP ${response.status}`);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    return response.json();
  }
  const list = async (cookie: string, overrides: Partial<ListingQuery> = {}) =>
    resultsSchema.parse(await ok(cookie, { ...query, ...overrides }));
  const detail = async (cookie: string, body: Exclude<ListingRequest, ListingQuery | ListingBatch>) =>
    detailSchema.parse(await ok(cookie, body));
  const notifications = (cookie: string) => fetch(origin + "/api/notifications/onboarding", {
    headers: { cookie }, redirect: "error", cache: "no-store",
  });
  const analyzeFile = (cookie: string, id: string, fileId: string, extra = {}) => fetch(origin + "/api/ai", {
    method: "POST", redirect: "error", body: JSON.stringify({ type: "attachment", id, fileId, ...extra }),
    headers: { origin, cookie, "X-Castle-Request": "workspace", "Content-Type": "application/json" },
  });
  async function alerts(cookie: string) {
    const response = await notifications(cookie);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    return alertResponse.parse(await response.json());
  }

  await rejected(await post("", query), 401, "SIGN_IN_REQUIRED");
  await rejected(await notifications(""), 401, "SIGN_IN_REQUIRED");
  await rejected(await post(admin, query, { origin: "https://other.example" }), 403, "CSRF_REJECTED");
  await rejected(await post(admin, query, { "X-Castle-Request": "" }), 403, "CSRF_REJECTED");
  await rejected(await post(member, assign(ONBOARDING_TEAM)), 403, "FORBIDDEN");
  await rejected(await post(member, query), 403, "FORBIDDEN");
  await rejected(await notifications(member), 403, "FORBIDDEN");
  const initial = await list(admin);
  assert.deepEqual(initial.people.map(person => person.id), [ownerId]);
  assert.equal(initial.counts.all, 0);

  const input = {
    ...emptyListing(employee.id), name: "Garden suite", address: "41 Maple Lane, Unit 2",
    salesRepresentative: "Charles" as const,
    contactEmail: "property-owner@example.org", followUp: query.today, notes: "Use the garden gate.",
  };
  const create = { type: "create", input } as const;
  await rejected(await post(admin, create), 400, "INVALID_ASSIGNEE");
  await rejected(await post(member, create), 403, "FORBIDDEN");
  const { upload, remove, download } = fileRequests(origin);
  const photo = new File([new Uint8Array([0, 10, 13, 97, 128, 255])], "Garden evidence.bin");
  const note = new File(["Private onboarding document contents"], "Owner agreement.txt");
  const empty = new File([], "empty.txt");
  await rejected(await upload(member, create, [photo]), 403, "FORBIDDEN");
  let id: string, fileId: string, otherId: string;
  const granted = await workspace(admin, assign(ONBOARDING_TEAM));
  try {
    assert.equal(granted.employees.find(person => person.id === employee.id)?.role, "Employee");
    const { people } = await list(member);
    assert.deepEqual(people.map(person => person.id), [ownerId, employee.id]);
    assert.deepEqual(await alerts(member), { viewerId: employee.id, alerts: [] });
    const created = await detail(member, create);
    id = created.listing.id;
    assert.equal(created.events[0].actorId, employee.id);
    assert.equal(created.listing.version, 1);
    assert.equal(created.listing.notes, input.notes);
    const analyze = (version: number) => fetch(origin + "/api/ai", {
      method: "POST", redirect: "error", body: JSON.stringify({ type: "listing", id, version }),
      headers: { origin, cookie: member, "X-Castle-Request": "workspace", "Content-Type": "application/json" },
    });
    const analysis = await analyze(1);
    assert.equal(analysis.status, 200);
    assert.deepEqual(await analysis.json(), { text: "Intake, review the first open item." });
    await rejected(await analyze(2), 409, "STALE_LISTING");
    // Listing IDs keep properties at the same address and their sales contacts independent.
    const annex = {
      ...input, name: "Garden annex", salesRepresentative: "Other" as const, followUp: "2030-04-20",
      plan: { ...input.plan, tasks: {
        licenceCheck: { ...blankTask, status: "Waiting for Owner" as const, reason: "Licence documents",
          followUp: "2030-04-09", expected: "2030-04-12" },
      } },
    };
    const shared = await detail(admin, { type: "create", input: annex });
    const sharedId = shared.listing.id;
    assert.notEqual(sharedId, id);
    const sameAddress = (await list(member, { search: input.address })).listings;
    assert.deepEqual(new Map(sameAddress.map(row => [row.id, row.salesRepresentative])),
      new Map([[id, "Charles"], [sharedId, "Other"]]));
    // The Intake licence reminder should stop affecting the SQL filter and sort immediately.
    assert.equal(shared.listing.nextFollowUp, annex.plan.tasks.licenceCheck.followUp);
    assert.deepEqual((await list(member, { filter: "due", sort: "followUp" })).listings.map(row => row.id), [sharedId, id]);
    const changed = await detail(admin, {
      type: "update", id: sharedId, version: shared.listing.version,
      input: { ...annex, address: "41  MAPLE Lane, Unit 2", salesRepresentative: "Ami",
        plan: { ...annex.plan, licence: "Not required" } },
    });
    assert.equal(changed.listing.nextFollowUp, annex.followUp);
    assert.deepEqual((await list(member, { filter: "due" })).listings.map(row => row.id), [id]);
    assert.deepEqual((await list(member, { sort: "followUp" })).listings.map(row => row.id), [id, sharedId]);
    const inactive = await detail(member, { type: "archive", id: sharedId, archived: true, version: changed.listing.version });
    assert.deepEqual((await list(member)).listings.map(row => row.id), [id]);
    const active = await detail(member, { type: "archive", id: sharedId, archived: false, version: inactive.listing.version });
    assert.equal((await list(admin)).listings.find(row => row.id === sharedId)?.salesRepresentative, "Ami");
    assert.deepEqual(await detail(member, { type: "detail", id }), created);
    assert.deepEqual(await ok(admin, batch("delete", [active.listing])), { count: 1 });
    const intakeChecks = ["agreement", "sales", "supplyList", "schedule"];
    const update = { type: "update", id, version: 1, input: {
      ...input, stage: "Listing Preparation", blocker: "Owner approval", checklist: intakeChecks,
      followUp: "2030-04-20", notes: "Use the garden gate.\nParking is at the rear.",
      plan: { ...input.plan, licence: "Not required", tasks: {
        supplies: { ...blankTask, status: "Waiting for Owner", reason: "Supplies", followUp: query.today, expected: "2030-04-12" },
      } },
    } } satisfies ListingRequest;
    await rejected(await post(member, { ...update, input: { ...update.input, checklist: ["agreement"] } }),
      400, "INVALID_PLAN");
    await rejected(await post(member, { ...update, input: { ...update.input,
      plan: { ...update.input.plan, prepDeadline: businessDate(input.plan.start, 8) },
    } }), 403, "FORBIDDEN");
    const updated = await detail(admin, update);
    assert.equal(updated.listing.version, 2);
    for (const [cookie, viewerId] of [[member, employee.id], [admin, ownerId]]) {
      const expected = listingAlerts([updated.listing], people, viewerId, onboardingToday());
      assert.ok(expected.some(alert => alert.listingId === id && alert.body.includes("Launch blocked")));
      assert.deepEqual(await alerts(cookie), { viewerId, alerts: expected });
    }
    await rejected(await post(member, update), 409, "STALE_LISTING");
    const logged = await detail(member, { type: "log", id, kind: "Call", text: "Owner confirmed availability." });
    assert.equal(logged.events[0].actorId, employee.id);
    const saved = await detail(admin, { type: "detail", id });
    assert.deepEqual(saved.events.map(event => event.kind), ["Call", "Activity", "Activity"]);
    assert.deepEqual(saved.listing.checklist, intakeChecks);
    assert.equal(saved.listing.notes, update.input.notes);
    const filtered = await list(member, {
      view: "pipeline", filter: "due", stage: "Listing Preparation", assigneeId: employee.id, search: "PROPERTY-OWNER", sort: "followUp",
    });
    assert.equal(filtered.counts.blocked, 1);
    assert.equal(filtered.byStage["Listing Preparation"], 1);
    assert.deepEqual(filtered.listings.map(item => item.id), [id]);
    assert.equal((await list(member, { assigneeId: ownerId })).listings.length, 0);
    assert.equal((await list(member, { search: "not a match" })).listings.length, 0);

    const attach = { type: "attach", id } as const;
    await rejected(await upload(member, attach, [photo], { origin: "https://other.example" }), 403, "CSRF_REJECTED");
    await invalidUpload(await upload(member, attach, []));
    await invalidUpload(await upload(member, attach, Array.from({ length: 21 }, () => photo)));
    await invalidUpload(await upload(member, attach, [new File([new Uint8Array(4 * 1024 * 1024)], "large.bin"), photo]));
    const attached = await fileResult(await upload(member, attach, [photo, note]));
    assert.equal(attached.listing.version, saved.listing.version);
    assert.equal(attached.files.length, 2);
    const evidence = attached.files.find(file => file.name === photo.name)!;
    fileId = evidence.id;
    assert.equal(evidence.size, photo.size);
    assert.equal(evidence.actorId, employee.id);
    assert.equal(evidence.actorName, employee.name);
    assert.equal(attached.events[0].kind, "Activity");
    assert.equal(attached.events[0].actorId, employee.id);
    assert.notEqual(attached.events[0].id, saved.events[0].id);
    await checkBytes(await download(admin, id, fileId), photo);
    await rejected(await download("", id, fileId), 401);
    await rejected(await fetch(origin + "/api/board-files?key=" + fileId,
      { headers: { cookie: admin }, redirect: "error" }), 404, "NOT_FOUND");
    await rejected(await remove(admin, id, fileId, { "X-Castle-Request": "" }), 403, "CSRF_REJECTED");
    const noteId = attached.files.find(file => file.name === note.name)!.id;
    const removed = await fileResult(await remove(admin, id, noteId));
    assert.equal(removed.listing.version, saved.listing.version);
    assert.deepEqual(removed.files, [evidence]);
    assert.equal(removed.events[0].kind, "Activity");
    assert.equal(removed.events[0].actorId, ownerId);
    assert.notEqual(removed.events[0].id, attached.events[0].id);
    await rejected(await download(member, id, noteId), 404, "NOT_FOUND");

    const archived = await detail(admin, { type: "archive", id, archived: true, version: saved.listing.version });
    assert.equal((await list(member)).listings.length, 0);
    assert.deepEqual((await alerts(member)).alerts, []);
    assert.equal((await list(admin, { filter: "archived" })).listings[0].id, id);
    await rejected(await post(member, { type: "log", id, kind: "Note", text: "Closed" }), 409, "ARCHIVED");
    await checkBytes(await download(member, id, fileId), photo);
    await rejected(await upload(member, attach, [note]), 409, "ARCHIVED");
    await rejected(await remove(admin, id, fileId), 409, "ARCHIVED");
    const restored = await detail(admin, { type: "archive", id, archived: false, version: archived.listing.version });
    assert.equal(restored.listing.archived, false);
    assert.deepEqual(restored.files, [evidence]);

    // An invalid part must leave neither a new listing nor a partial edit.
    const other = { ...input, assigneeId: ownerId, name: "Upper suite" };
    const link = { name: "Property budget", url: "https://docs.google.com/spreadsheets/d/property-budget/edit" };
    const withFiles = { type: "create", input: { ...other, attachmentLinks: [link] } } satisfies ListingRequest;
    await invalidUpload(await upload(admin, withFiles, [note, empty]));
    assert.equal((await list(admin, { search: other.name })).listings.length, 0);
    const second = await fileResult(await upload(admin, withFiles, [note]));
    assert.deepEqual(second.listing.attachmentLinks, [link]);
    otherId = second.listing.id;
    assert.equal(second.files.length, 1);
    await checkBytes(await download(member, otherId, second.files[0].id), note);
    await rejected(await download(admin, otherId, fileId), 404, "NOT_FOUND");
    await rejected(await remove(member, otherId, fileId), 404, "NOT_FOUND");
    const edit = { type: "update", id: otherId, version: second.listing.version, input: { ...other, bedrooms: 2 } } as const;
    await invalidUpload(await upload(member, edit, [photo, empty]));
    const readOther = () => detail(admin, { type: "detail", id: otherId });
    assert.deepEqual(await readOther(), second);
    const edited = await fileResult(await upload(member, edit, [photo]));
    assert.equal(edited.listing.bedrooms, 2);
    assert.equal(edited.listing.version, second.listing.version + 1);
    assert.equal(edited.files.length, 2);
    assert(edited.files.some(file => file.id === second.files[0].id));
    await checkBytes(await download(admin, otherId, edited.files.find(file => file.name === photo.name)!.id), photo);
    await rejected(await upload(member, edit, [note]), 409, "STALE_LISTING");
    assert.deepEqual(await readOther(), edited);
    const plain = await detail(admin, { ...edit, version: edited.listing.version, input: { ...other, bedrooms: 3 } });
    assert.deepEqual(plain.files, edited.files);
    assert.deepEqual(plain.listing.attachmentLinks, [link]);
    await checkBytes(await download(member, otherId, second.files[0].id), note);
    const summary = JSON.stringify(await ok(member, query));
    assert(![fileId, photo.name, note.name, await note.text(), link.name, link.url].some(value => summary.includes(value)),
      "File details leaked into the listings page");

    // A new note changes the timestamp without changing the editable version.
    const stale = batch("delete", [plain.listing, restored.listing]);
    const latest = await detail(admin, { type: "log", id, kind: "Note", text: "Keep this update" });
    assert.equal(latest.listing.version, restored.listing.version);
    await rejected(await post(member, stale), 409, "STALE_LISTING");
    assert.deepEqual(await readOther(), plain);
    await checkBytes(await download(member, id, fileId), photo);

    const archive = batch("archive", [plain.listing, latest.listing]);
    assert.deepEqual(await ok(member, archive), { count: 2 });
    const archivedRows = (await list(admin, { filter: "archived" })).listings;
    assert.equal(archivedRows.length, 2);
    assert.equal((await readOther()).events[0].actorId, employee.id);
    assert.deepEqual((await alerts(member)).alerts, []);

    // A batch can restore two listings alongside an active one at the same address.
    const replacement = await detail(admin, create);
    const restore = batch("restore", archivedRows);
    assert.deepEqual(await ok(admin, restore), { count: 2 });
    const atAddress = (await list(admin, { search: input.address })).listings;
    assert.deepEqual(new Set(atAddress.map(row => row.id)), new Set([id, otherId, replacement.listing.id]));
    assert.deepEqual((await list(admin, { filter: "archived" })).listings, []);
    assert.deepEqual(await ok(member, batch("delete", [replacement.listing])), { count: 1 });
    const recovered = await readOther();
    assert.deepEqual(recovered.files, plain.files);
    assert.deepEqual(recovered.events.slice(0, 2).map(event => event.text), ["Restored the listing", "Archived the listing"]);
    assert.equal(recovered.listing.version, plain.listing.version + 2);

    // Exercise a complete 137.8 KiB UTF-8 transcript alongside unrelated files.
    const transcript = "会议记录\n" + "业主：周五完成清洁。\n".repeat(4550) + "会议结束：钥匙交接推迟至周一。";
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Schedule");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const analyzed = await fileResult(await upload(member, attach, [
      new File([transcript], "Private upload 会议记录.txt", { type: "text/plain" }),
      new File([new Uint8Array(await pdf.save())], "Private upload.pdf", { type: "application/pdf" }),
      new File([png], "Private upload.png", { type: "image/png" }),
      new File(["Bearer " + randomBytes(18).toString("hex")], "Private upload secret.txt"),
      note,
    ]));
    const fileWith = (suffix: string) => analyzed.files.find(file => file.name.endsWith(suffix))!.id;
    const textId = fileWith("会议记录.txt");
    await rejected(await analyzeFile("", id, textId), 401, "SIGN_IN_REQUIRED");
    await rejected(await analyzeFile(member, id, "invalid"), 400, "VALIDATION_ERROR");
    await rejected(await analyzeFile(member, id, textId, { contents: transcript.slice(0, 60) }), 400, "VALIDATION_ERROR");
    await rejected(await analyzeFile(member, otherId, textId), 404);
    await rejected(await analyzeFile(member, randomUUID(), textId), 404);
    const profile = granted.employees.find(person => person.id === employee.id)!;
    const access = { type: "setPageAccess", employeeId: employee.id, revision: profile.accessRevision ?? 0 } as const;
    await workspace(admin, { ...access, pageAccess: { ...profile.pageAccess, assistant: false } });
    await rejected(await analyzeFile(member, id, textId), 403, "FORBIDDEN");
    await workspace(admin, { ...access, revision: access.revision + 1, pageAccess: profile.pageAccess ?? {} });
    await rejected(await analyzeFile(member, id, fileId), 422);
    await rejected(await analyzeFile(member, id, fileWith("secret.txt")), 400, "AI_SENSITIVE_INPUT");
    for (const [cookie, selected, kind] of [
      [member, textId, "Transcript"], [admin, fileWith(".pdf"), "PDF"], [admin, fileWith(".png"), "Image"],
    ]) {
      const reply = await analyzeFile(cookie, id, selected);
      assert.equal(reply.status, 200, kind + " analysis failed");
      assert.match(reply.headers.get("cache-control") ?? "", /private.*no-store/i);
      assert.deepEqual(await reply.json(), { text: kind + ", confirm the follow up." });
    }
    await fileResult(await remove(member, id, textId));
    await rejected(await analyzeFile(member, id, textId), 404);
  } finally {
    await workspace(admin, assign(employee.team));
  }

  await rejected(await post(member, query), 403, "FORBIDDEN");
  await rejected(await notifications(member), 403, "FORBIDDEN");
  await rejected(await post(member, { type: "detail", id }), 403, "FORBIDDEN");
  await rejected(await post(member, { type: "log", id, kind: "Note", text: "No access" }), 403, "FORBIDDEN");
  await rejected(await download(member, id, fileId), 403, "FORBIDDEN");
  await rejected(await analyzeFile(member, id, fileId), 403, "FORBIDDEN");
  await rejected(await upload(member, { type: "attach", id }, [note]), 403, "FORBIDDEN");
  await rejected(await remove(member, id, fileId), 403, "FORBIDDEN");
  await checkBytes(await download(admin, id, fileId), photo);
  assert.equal((await list(admin, { assigneeId: "unassigned" })).listings[0].id, id);
  for (const cookie of [admin, member]) {
    const response = await fetch(origin + "/api/workspace", { headers: { cookie }, redirect: "error" });
    assert.equal(response.status, 200);
    const raw = await response.text();
    assert(![id, fileId, photo.name, note.name, await note.text(), input.contactEmail, input.address,
      "Owner confirmed availability."].some(text => raw.includes(text)),
      "Listing data leaked into the ordinary workspace response");
  }
  const deletion = batch("delete", (await list(admin)).listings.filter(item => item.id === id || item.id === otherId));
  assert.equal(deletion.listings.length, 2);
  await rejected(await post(member, deletion), 403, "FORBIDDEN");
  assert.deepEqual(await ok(admin, deletion), { count: 2 });
  await rejected(await post(admin, { type: "detail", id }), 404, "NOT_FOUND");
  await rejected(await download(admin, id, fileId), 404, "NOT_FOUND");
  const remaining = await list(admin);
  assert.equal(remaining.counts.all + remaining.counts.archived, 0);
  console.log("Listing onboarding access, alerts, filters, history, version checks, files, batch actions and revocation passed.");
  await verifyIntake({
    origin, admin, member, ownerId, rejected, assigneeId: employee.id,
    setEligible: enabled => workspace(admin, assign(enabled ? ONBOARDING_TEAM : employee.team)),
    list: (assigneeId = "") => list(admin, { assigneeId }),
    detail: id => detail(admin, { type: "detail", id }),
    update: ({ id, version }, input) => detail(admin, { type: "update", id, version, input }),
    remove: listing => ok(admin, batch("delete", [listing])),
  });
}
