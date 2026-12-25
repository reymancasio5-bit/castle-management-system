import assert from "node:assert/strict";
import test from "node:test";
import { workspaceSchema } from "../src/lib/domain";
import { checkRestoredListing, detachListingMember, transferSummary, transferWork } from "../src/lib/member-transfer";
import { changeListing, checklist, emptyListing, type Listing, type ListingEvent } from "../src/lib/onboarding";
import { demoDeleteMemberListings, demoListingCount, demoTransferListings, storageKey } from "../src/lib/onboarding-demo";
import { blankTask } from "../src/lib/onboarding-plan";
import { createSeed } from "../src/lib/seed";
import { canAccessOnboarding } from "../src/lib/teams";
import { scopedWorkspace } from "../src/lib/workspace";

const now = "2030-03-10T12:00:00.000Z";

test("transfer counts only outstanding work and keeps original membership, activity and submissions", () => {
  const state = createSeed();
  const [actor, from, , , , to] = state.employees;
  const project = state.projects[0];
  const [open, done, archived] = state.tasks;
  open.assigneeId = done.assigneeId = archived.assigneeId = from.id;
  open.status = "In Review";
  open.submissions.push({ id: "old", authorId: from.id, note: "Submitted", createdAt: open.createdAt });
  done.status = "Done";
  archived.archived = true;
  state.projects.push({ ...project, id: "closed", status: "Done" }, { ...project, id: "archive", archived: true });
  state.tasks.push({ ...open, id: "hidden", projectId: "archive" });
  const original = structuredClone(state);
  const expected = { projects: 1, tasks: 1 };
  assert.deepEqual(transferSummary(state, from), expected);
  assert.deepEqual(transferWork(state, from, to, actor, now), expected);
  assert.deepEqual(transferSummary(state, from), { projects: 0, tasks: 0 });
  assert.equal(project.ownerId, to.id);
  assert.deepEqual(project.memberIds, [...original.projects[0].memberIds, to.id]);
  assert.equal(open.assigneeId, to.id);
  assert.equal(open.updatedAt, now);
  assert.deepEqual(open.submissions, original.tasks[0].submissions);
  assert.deepEqual(open.activity.slice(1), original.tasks[0].activity);
  assert.equal(open.activity[0].actorId, actor.id);
  assert(state.activity.some(item => item.id === open.activity[0].id));
  assert.deepEqual(state.tasks.slice(1), original.tasks.slice(1));
  assert.deepEqual(state.projects.slice(1), original.projects.slice(1));
  assert.deepEqual(state.notifications.slice(2), original.notifications);
  const inbox = scopedWorkspace(state, to.id).notifications;
  assert.equal(inbox.filter(item => item.createdAt === now && !item.read).length, 2);
  assert(workspaceSchema.safeParse(state).success);
});

test("transfers add project membership without changing the owner or the visible task list", () => {
  const state = createSeed();
  const [actor, , from, , , to] = state.employees;
  const ownerId = state.projects[0].ownerId;
  from.accessStatus = "deactivated";
  assert.deepEqual(transferWork(state, from, to, actor, now), { projects: 0, tasks: 1 });
  assert.equal(state.projects[0].ownerId, ownerId);
  assert(state.projects[0].memberIds.includes(to.id));
  const visible = scopedWorkspace(state, to.id).tasks;
  assert.deepEqual(visible.map(item => item.id), ["t1", "t2", "t3"]);
  assert.deepEqual(visible.filter(item => item.assigneeId === to.id).map(item => item.id), ["t1"]);
});

test("standalone oversight transfers once per task to a manager or falls back to the administrator", () => {
  for (const role of ["Manager", "Employee"] as const) {
    const state = createSeed();
    const [actor, from, , , , to] = state.employees;
    to.role = role;
    const [both, overseen, assigned] = state.tasks;
    for (const task of state.tasks) task.projectId = null;
    both.assigneeId = assigned.assigneeId = from.id;
    both.standaloneOwnerId = overseen.standaloneOwnerId = from.id;
    assigned.standaloneOwnerId = actor.id;
    overseen.status = "In Review";
    const previous = overseen.assigneeId;
    assert.equal(transferSummary(state, from).tasks, 3);
    assert.equal(transferWork(state, from, to, actor, now).tasks, 3);
    const reviewer = role === "Employee" ? actor.id : to.id;
    assert.equal(both.assigneeId, to.id);
    assert.equal(both.standaloneOwnerId, reviewer);
    assert.equal(overseen.assigneeId, previous);
    assert.equal(overseen.standaloneOwnerId, reviewer);
    assert.equal(assigned.standaloneOwnerId, actor.id);
    assert.equal(assigned.assigneeId, to.id);
    assert(state.notifications.some(n => n.recipientId === reviewer && n.kind === "Review request" && n.taskId === overseen.id));
    assert(scopedWorkspace(state, to.id).tasks.some(t => t.id === overseen.id));
  }
});

test("invalid or inactive recipients and unauthorized actors leave work untouched", () => {
  const state = createSeed();
  const [actor, from, to] = state.employees;
  const before = structuredClone(state);
  for (const accessStatus of ["deactivated", "removed"] as const) {
    assert(!canAccessOnboarding({ ...actor, accessStatus }));
    assert.throws(() => transferWork(state, from, { ...to, accessStatus }, actor, now), { code: "INVALID_ASSIGNEE" });
    assert.throws(() => transferWork(state, from, to, { ...actor, accessStatus }, now), { status: 403 });
  }
  assert.throws(() => transferWork(state, from, from, actor, now), { code: "INVALID_ASSIGNEE" });
  assert.throws(() => transferWork(state, from, to, from, now), { status: 403 });
  assert.deepEqual(state, before);
});

test("restored open listings drop unavailable assignees while live listings retain historical ownership", () => {
  const { employees } = createSeed();
  const [actor, , , , , member, other] = employees;
  member.accessStatus = "removed";
  const people = employees.filter(canAccessOnboarding);
  const previous: Listing = { ...emptyListing(member.id), id: "archived", name: "Archived listing", address: "123 Main St",
    createdAt: now, updatedAt: now, version: 1, archived: true };
  const command = { type: "archive", id: previous.id, archived: false, version: 1 } as const;
  const restore = (item: Listing) => {
    const { listing, event } = changeListing(command, item, actor, people);
    checkRestoredListing(listing, event, people);
    return { listing, event };
  };
  const { listing, event } = restore(previous);
  assert.equal(listing.assigneeId, "");
  assert.equal(listing.version, 2);
  assert.match(event.text, /assignee/);
  assert.equal(restore({ ...previous, assigneeId: other.id }).listing.assigneeId, other.id);
  assert.equal(restore({ ...previous, stage: "Live" }).listing.assigneeId, member.id);
  assert.equal(previous.assigneeId, member.id);
});

test("account deletion clears plan references without changing another specialist's assignment or notes", () => {
  const listing: Listing = { ...emptyListing("specialist"), id: "listing", name: "New listing", address: "123 Main St",
    createdAt: now, updatedAt: now, version: 2, archived: false };
  const { plan } = listing;
  plan.listingOwnerId = plan.reviewerId = "former";
  plan.tasks.sales = { ...blankTask, ownerId: "former", note: "former" };
  plan.issues.push({ id: "issue", ownerId: "former", severity: "Minor", significant: false, status: "Open",
    cause: "Chip", actions: "Reported", next: "Repair", estimated: "2030-04-22", assistance: "No" });
  const later = "2030-04-01T12:00:00.000Z";
  assert(detachListingMember(listing, "former", "admin", later));
  assert.equal(listing.assigneeId, "specialist");
  assert.equal(plan.listingOwnerId, "");
  assert.equal(plan.reviewerId, "");
  assert.deepEqual(plan.tasks.sales, { ...blankTask, note: "former" });
  assert.equal(plan.issues[0].ownerId, "admin");
  assert(!detachListingMember(listing, "former", "admin", now));
  assert.equal(listing.version, 3);
  assert.equal(listing.updatedAt, later);
});

test("demo handoff transfers open listings and deletion clears historic assignments and attribution", () => {
  const state = createSeed();
  const [actor, , other, , , from, to] = state.employees;
  const base: Listing = { ...emptyListing(from.id), id: "open", name: "New listing", address: "123 Main St",
    createdAt: now, updatedAt: now, version: 3, archived: false };
  const listings: Listing[] = [base, { ...base, id: "archived", archived: true },
    { ...base, id: "live", stage: "Live", checklist: checklist.map(step => step.id) }];
  const old: ListingEvent = { id: "old", actorId: from.id, actorName: from.name, kind: "Note", text: "Note", createdAt: now };
  const file = { id: crypto.randomUUID(), name: "Report.pdf", size: 42, actorId: from.id, actorName: from.name, createdAt: now };
  let data = JSON.stringify({ listings, history: { open: [old] }, files: { open: [file] } });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => key === storageKey ? data : null,
    setItem: (key: string, value: string) => { assert.equal(key, storageKey); data = value; },
  } });
  try {
    from.accessStatus = "deactivated";
    assert.equal(demoListingCount(state, from.id), 1);
    assert.throws(() => demoTransferListings(state, from, other, actor), { code: "INVALID_ASSIGNEE" });
    assert.equal(demoTransferListings(state, from, to, actor), 1);
    assert.equal(demoListingCount(state, from.id), 0);
    assert.equal(demoListingCount(state, to.id), 1);
    assert.equal(demoTransferListings(state, from, other, actor), 0);
    const saved = JSON.parse(data);
    assert.equal(saved.listings[0].version, 4);
    assert.deepEqual(saved.listings.slice(1), listings.slice(1));
    assert.equal(saved.history.open[0].actorId, actor.id);
    assert.deepEqual(saved.history.open.slice(1), [old]);
    from.accessStatus = "removed";
    demoDeleteMemberListings(state, from.id, actor.id);
    const deleted = JSON.parse(data);
    assert.deepEqual(deleted.listings[0], saved.listings[0]);
    assert.deepEqual(deleted.listings.slice(1).map((item: Listing) => [item.assigneeId, item.version]), [["", 4], ["", 4]]);
    const author = { actorId: "deleted", actorName: "Deleted user" };
    assert.deepEqual(deleted.history.open, [saved.history.open[0], { ...old, ...author }]);
    assert.deepEqual(deleted.files.open, [{ ...file, ...author }]);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
