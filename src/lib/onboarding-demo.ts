import { z } from "zod";
import { CastleError, deletedMemberId, type Employee, type Workspace } from "./domain";
import { castleApi } from "./api";
import { browserFiles } from "./browser-files";
import { detachListingMember, listingTransferText } from "./member-transfer";
import {
  attachRequest, fileEvent, fileReference, listingFile, listingFileSchema, validateListingFiles,
  type FileMutation, type ListingFile,
} from "./listing-files";
import {
  changeListing, checklist, duplicateAddress, emptyListing, eventPageSize, eventSchema, listingSummary,
  filters, followUpDue, laneSize, listingRequest, listingSchema, missingListing, nextFollowUp, pageSize, planListingBatch, stages, teamMemberSchema,
  type Listing, type ListingBatch, type ListingEvent, type ListingQuery, type ListingRequest, type Results, type TeamMember,
} from "./onboarding";
import { canAccessOnboarding } from "./teams";
import { localDay } from "./local-day";
import { businessDate, defaultPlan } from "./onboarding-plan";

type Storage = { listings: Listing[]; history: Record<string, ListingEvent[]>; files: Record<string, ListingFile[]> };
export const storageKey = "castle.demo-listings.v1";
let fallback: Storage | undefined;

function sample(people: TeamMember[]): Storage {
  const now = Date.now();
  const day = (offset: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + offset);
    return localDay(date);
  };
  const when = (days: number) => new Date(now + days * 86400000).toISOString();
  const history: Storage["history"] = {};
  const listings = [
    ["Willow House", "18 Willow Lane, Toronto", "Maya Chen", 1, 1, "Request updated exterior photos"],
    ["Lakeside Loft", "45 Pier Street, Hamilton", "Daniel Park", 0, 2, "Schedule the owner introduction"],
    ["Cedar Ridge Cabin", "62 Birch Road, Muskoka", "Sam Brooks", 3, 0, "Confirm weekend rates"],
    ["The Harbour Suite", "17 Bay Walk, Toronto", "Ava Martin", 4, 1, "Verify the booking calendar"],
    ["Parkside Terrace", "82 Garden Way, Ottawa", "Lee Gray", 6, 2, ""],
    ["Maple Mews", "8 Maple Crescent, Ottawa", "Grace Lewis", 3, 1, "Finish the photo gallery"],
    ["Queen West Studio", "29 Oak Avenue, Toronto", "Tom Bell", 0, 0, "Arrange a property visit"],
  ] as const;
  return { history, files: {}, listings: listings.map(([name, address, contactName, stage, member, nextStep], index) => {
    const id = "sample-" + index;
    const person = people[member % people.length];
    const createdAt = when(-[4,0,15,16,24,14,1][index]);
    const plan = defaultPlan(createdAt.slice(0, 10));
    if (stage > 0) plan.licence = "Not required";
    history[id] = [{ id: "sample-event-" + index, actorId: person.id, actorName: person.name,
      kind: "Activity", text: "Created sample listing", createdAt }];
    return {
      ...emptyListing(person.id), id, name, address, contactName, nextStep, stage: stages[stage],
      contactEmail: contactName.toLowerCase().replace(" ", ".") + "@example.com", bedrooms: 2, guests: 4, bathrooms: 1,
      propertyType: index === 0 ? "House" : index === 2 ? "Cabin" : "Apartment",
      plan, checklist: checklist.filter(step => step.id !== "licence" && step.phase < stage).map(item => item.id),
      targetDate: businessDate(plan.start, 13),
      followUp: stage === 6 ? "" : day([0,2,-1,1,0,3,4][index]),
      blocker: index === 2 ? "Waiting on owner approval for peak season rates" : "",
      channels: index % 2 ? ["Airbnb"] : ["Airbnb","Vrbo"], version: 1, archived: false, createdAt, updatedAt: when(-index),
    };
  }) };
}

function read(people: TeamMember[]): Storage {
  let saved;
  try { saved = localStorage.getItem(storageKey); } catch { /* Sandboxed demo. */ }
  if (!saved) return structuredClone(fallback ??= sample(people));
  try {
    const value = JSON.parse(saved) as Storage;
    return { listings: listingSchema.array().parse(value.listings),
      files: Object.fromEntries(Object.entries(value.files ?? {}).map(([key, files]) => [key, listingFileSchema.array().parse(files)])),
      history: Object.fromEntries(Object.entries(value.history).map(([key, events]) => [key, eventSchema.array().parse(events)])) };
  } catch { throw new CastleError("Could not read saved demo listings.", "DEMO_STORAGE_ERROR"); }
}

export function demoResults(listings: Listing[], people: TeamMember[], query: ListingQuery): Results {
  const counts = Object.fromEntries(filters.map(key => [key, 0])) as Results["counts"];
  const byStage: Results["byStage"] = {};
  const visible = listings.filter(item => {
    const live = item.stage === "Live";
    const match = {
      all: !item.archived, active: !item.archived && !live, due: !item.archived && followUpDue(item, query.today),
      blocked: !item.archived && !!item.blocker, live: !item.archived && live, archived: item.archived,
    };
    for (const key of filters) if (match[key]) counts[key]++;
    if (!match[query.filter] || (query.stage && item.stage !== query.stage)) return false;
    if (query.assigneeId === "unassigned" ? people.some(p => p.id === item.assigneeId)
      : query.assigneeId && item.assigneeId !== query.assigneeId) return false;
    if (![item.name, item.address, item.contactName, item.contactPhone, item.contactEmail, item.nextStep]
      .join(" ").toLowerCase().includes(query.search.toLowerCase())) return false;
    byStage[item.stage] = (byStage[item.stage] ?? 0) + 1;
    return true;
  });
  const sortDate = (item: Listing) => (query.sort === "launch" ? item.targetDate : nextFollowUp(item)) || "9999";
  visible.sort((a,b) => (query.sort === "recent" ? b.updatedAt.localeCompare(a.updatedAt)
    : query.sort === "name" ? a.name.localeCompare(b.name)
    : sortDate(a).localeCompare(sortDate(b))) || a.id.localeCompare(b.id));
  const offset = (query.page - 1) * pageSize;
  const page = query.view === "pipeline"
    ? stages.flatMap(stage => visible.filter(item => item.stage === stage).slice(0, laneSize))
    : visible.slice(offset, offset + pageSize);
  return { counts, byStage, people, listings: page.map(listingSummary) };
}

function addressKey(address: string) { return address.trim().toLowerCase().replace(/\s+/g, " "); }

function checkAddress(listings: Listing[], listing: Listing) {
  if (!listing.archived && listings.some(item => item.id !== listing.id && !item.archived &&
      addressKey(item.address) === addressKey(listing.address))) throw duplicateAddress();
}

function eligiblePeople(workspace: Workspace) {
  return workspace.employees.filter(canAccessOnboarding).map(p => teamMemberSchema.parse(p));
}

export function demoAlertListings(workspace: Workspace) {
  return read(eligiblePeople(workspace)).listings.filter(item => !item.id.startsWith("sample-") || item.version > 1);
}

function openFor(listing: Listing, employeeId: string) {
  return listing.assigneeId === employeeId && !listing.archived && listing.stage !== "Live";
}

export function demoListingCount(workspace: Workspace, employeeId: string): number {
  return read(eligiblePeople(workspace)).listings.filter(item => openFor(item, employeeId)).length;
}

export function demoTransferListings(workspace: Workspace, from: Employee, to: Employee, actor: Employee): number {
  const state = read(eligiblePeople(workspace));
  const listings = state.listings.filter(item => openFor(item, from.id));
  if (!listings.length) return 0;
  const text = listingTransferText(from, to, actor);
  const createdAt = new Date().toISOString();
  for (const item of listings) {
    item.assigneeId = to.id;
    item.updatedAt = createdAt;
    item.version++;
    (state.history[item.id] ??= []).unshift({
      id: crypto.randomUUID(), actorId: actor.id, actorName: actor.name, kind: "Activity", text, createdAt,
    });
  }
  publish(state, false);
  return listings.length;
}

export function demoDeleteMemberListings(workspace: Workspace, employeeId: string, adminId: string) {
  const state = read(eligiblePeople(workspace));
  const now = new Date().toISOString();
  let changed = false;
  for (const item of state.listings) {
    if (detachListingMember(item, employeeId, adminId, now)) changed = true;
  }
  for (const records of [...Object.values(state.history), ...Object.values(state.files)]) {
    for (const record of records) {
      if (record.actorId !== employeeId) continue;
      record.actorId = deletedMemberId;
      record.actorName = "Deleted user";
      changed = true;
    }
  }
  if (changed) publish(state, false);
}

async function withListings<T>(operation: (state: Storage, actor: TeamMember, people: TeamMember[]) => Promise<T>) {
  const run = async () => {
    const workspace = await castleApi.getWorkspace();
    const people = eligiblePeople(workspace);
    const actor = people.find(person => person.id === workspace.viewerId);
    if (!actor) throw new CastleError("Onboarding access required.", "FORBIDDEN", 403);
    return operation(read(people), actor, people);
  };
  return navigator.locks ? navigator.locks.request(storageKey, run) : run();
}

// Compound IndexedDB keys cannot overlap the board's string keys.
const fileKey = (id: string, fileId: string) => [storageKey, id, fileId];
const missingFile = () => new CastleError("This listing file is unavailable.", "NOT_FOUND", 404);
const demoCommand = z.union([listingRequest, attachRequest, fileReference.extend({ type: z.literal("removeFile") })]);

export async function demoListingDownload(id: string, fileId: string): Promise<Blob> {
  return withListings(async state => {
    if (!fileReference.safeParse({ id, fileId }).success || !state.listings.some(item => item.id === id) ||
        !state.files[id]?.some(file => file.id === fileId)) throw missingFile();
    const blob: unknown = await browserFiles("readonly", store => store.get(fileKey(id, fileId))).catch(() => {
      throw new CastleError("Could not open this file in this browser.", "DEMO_STORAGE_ERROR");
    });
    if (!(blob instanceof Blob)) throw missingFile();
    return blob;
  });
}

function publish(state: Storage, filesChanged: boolean) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(storageKey, JSON.stringify(state));
    else if (filesChanged) throw new Error();
  } catch (error) {
    // Only edits without file changes can fall back to the in-memory preview.
    if (filesChanged || !(error instanceof DOMException && error.name === "SecurityError")) {
      throw new CastleError("Could not save this demo listing. Check browser storage.", "DEMO_STORAGE_ERROR");
    }
  }
  fallback = state;
}

async function discard(keys: string[][]) {
  if (keys.length) await browserFiles("readwrite", store => keys.map(key => store.delete(key))[0]);
}

async function save(state: Storage, id: string, files: File[], added: ListingFile[], removed?: ListingFile) {
  // Save all new bytes in one transaction before publishing any references.
  if (added.length) {
    try {
      await browserFiles("readwrite", store =>
        added.map((item, index) => store.add(files[index], fileKey(id, item.id)))[0]);
    } catch { throw new CastleError("Could not save these files. Check browser storage.", "DEMO_STORAGE_ERROR"); }
  }
  try { publish(state, !!added.length || !!removed); }
  catch (error) {
    await discard(added.map(item => fileKey(id, item.id))).catch(() => {});
    throw error;
  }
  // An unsuccessful edit must leave the old file intact.
  if (removed) await discard([fileKey(id, removed.id)]).catch(() => {});
}

async function applyBatch(state: Storage, command: ListingBatch, actor: TeamMember, people: TeamMember[]) {
  const plan = planListingBatch(command, state.listings, actor, people);
  if (plan.deleteIds) {
    const ids = new Set(plan.deleteIds);
    const keys = plan.deleteIds.flatMap(id => (state.files[id] ?? []).map(file => fileKey(id, file.id)));
    const next = {
      listings: state.listings.filter(item => !ids.has(item.id)),
      history: { ...state.history }, files: { ...state.files },
    };
    for (const id of ids) {
      delete next.history[id];
      delete next.files[id];
    }
    // Keep the original references until the IndexedDB transaction commits.
    // If it aborts, all bytes are still available and we can restore the selection.
    publish(next, keys.length > 0);
    try { await discard(keys); }
    catch {
      publish(state, true);
      throw new CastleError("Could not delete listing files. Check browser storage and try again.", "DEMO_STORAGE_ERROR");
    }
  } else {
    // Changes stay private until every restore passes the active address check.
    for (const { listing, event } of plan.changes) {
      checkAddress(state.listings, listing);
      state.listings[state.listings.findIndex(item => item.id === listing.id)] = listing;
      (state.history[listing.id] ??= []).unshift(event);
    }
    publish(state, false);
  }
  return { count: command.listings.length };
}

export async function demoRequest(value: ListingRequest | FileMutation, files: File[] = []) {
  return withListings(async (state, actor, people) => {
    const parsed = demoCommand.safeParse(value);
    if (!parsed.success) throw new CastleError("Invalid listing request.", "INVALID_INPUT");
    const command = parsed.data;
    if (!Array.isArray(files) || files.some(file => !(file instanceof File)) ||
        (files.length && !["create", "update", "attach"].includes(command.type))) {
      throw new CastleError("Select files to upload from this device.", "INVALID_UPLOAD");
    }
    if (command.type === "attach" || files.length) validateListingFiles(files);
    if (command.type === "list") return demoResults(state.listings, people, command);
    if (command.type === "batch") return applyBatch(state, command, actor, people);
    const previous = "id" in command ? state.listings.find(item => item.id === command.id) : undefined;
    if (command.type === "detail") {
      if (!previous) throw missingListing();
      const events = state.history[previous.id];
      const offset = command.before ? events.findIndex(event => event.id === command.before) + 1 || events.length : 0;
      return { listing: command.before ? listingSummary(previous) : previous, files: command.before ? [] : state.files[previous.id] ?? [],
        events: events.slice(offset, offset + eventPageSize), more: events.length > offset + eventPageSize };
    }
    let listing: Listing;
    const changes: ListingEvent[] = [];
    if (command.type === "attach" || command.type === "removeFile") {
      if (!previous) throw missingListing();
      if (previous.archived) throw new CastleError("Restore this listing before changing files.", "ARCHIVED", 409);
      listing = { ...previous };
    } else {
      const change = changeListing(command, previous, actor, people);
      listing = change.listing;
      changes.push(change.event);
    }
    checkAddress(state.listings, listing);

    const current = state.files[listing.id] ?? [];
    const added = files.map(file => listingFile(file, actor));
    let removed: ListingFile | undefined;
    if (command.type === "removeFile") {
      removed = current.find(item => item.id === command.fileId);
      if (!removed) throw missingFile();
      state.files[listing.id] = current.filter(item => item.id !== command.fileId);
      changes.unshift(fileEvent("removeFile", [removed], actor));
    } else if (added.length) {
      state.files[listing.id] = [...added].reverse().concat(current);
      changes.unshift(fileEvent("attach", added, actor));
    }
    if (command.type === "attach" || command.type === "removeFile") listing.updatedAt = changes[0].createdAt;
    state.listings = [listing, ...state.listings.filter(item => item.id !== listing.id)];
    const events = state.history[listing.id] ??= [];
    events.unshift(...changes);
    await save(state, listing.id, files, added, removed);
    return { listing, files: state.files[listing.id] ?? [], events: events.slice(0,eventPageSize), more: events.length > eventPageSize };
  });
}
