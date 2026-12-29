import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { CastleError, type Employee } from "../domain";
import { headers, mutationBody } from "../gateway";
import { fileReference, type FileMutation } from "../listing-files";
import {
  changeListing, duplicateAddress, eventPageSize, laneSize, listingRequest, listingSchema, listingSummary, missingListing,
  pageSize, planListingBatch, teamMemberSchema, type Listing, type ListingBatch, type ListingQuery, type ListingRequest, type TeamMember,
} from "../onboarding";
import { canAccessOnboarding } from "../teams";
import { activeEmployeeSql, sessionViewer } from "./auth";
import { transaction } from "./database";
import { parseListingUpload, readListingFile, removeListingFile, storeListingFiles } from "./listing-files";
import { databaseFailure, sessionCookie } from "./routes";

// All interpolation below is from these closed sets. Search text, dates, IDs
// and pagination values are parameters. Count and page share a single snapshot.
const ordering = {
  recent: "updated_at DESC", launch: "target_date ASC NULLS LAST",
  followUp: "COALESCE(NULLIF(data->>'nextFollowUp',''), follow_up) ASC NULLS LAST", name: "lower(data->>'name') ASC",
};
const conditions = {
  all: "NOT archived", active: "NOT archived AND stage <> 'Live'",
  due: "NOT archived AND stage <> 'Live' AND COALESCE(NULLIF(data->>'nextFollowUp',''), follow_up) <= $1",
  blocked: "NOT archived AND data->>'blocker' <> ''", live: "NOT archived AND stage = 'Live'", archived: "archived",
};
async function search(db: PoolClient, query: ListingQuery, eligible: string[]) {
  const pipeline = query.view === "pipeline";
  const where = [conditions[query.filter]];
  const args: (string | number | string[])[] = [query.today];
  const bind = (value: string | string[]) => "$" + args.push(value);
  if (query.search) where.push(`strpos(lower(concat_ws(' ', data->>'name', data->>'address', data->>'contactName',
    data->>'contactEmail', data->>'contactPhone', data->>'nextStep')), lower(${bind(query.search)})) > 0`);
  if (query.assigneeId === "unassigned") {
    where.push(`(assignee_id IS NULL OR NOT (assignee_id = ANY(${bind(eligible)}::text[])))`);
  } else if (query.assigneeId) where.push("assignee_id = " + bind(query.assigneeId));
  if (query.stage) where.push("stage = " + bind(query.stage));
  const limit = pipeline ? laneSize : pageSize;
  const offset = pipeline ? 0 : (query.page - 1) * pageSize;
  const counts = Object.entries(conditions).map(([name, condition]) =>
    `'${name}', count(*) FILTER (WHERE ${condition})`).join(", ");
  const { rows: [result] } = await db.query(`
    WITH matched AS (
      SELECT id, stage, row_number() OVER (
        ${pipeline ? "PARTITION BY stage" : ""} ORDER BY ${ordering[query.sort]}, id
      ) AS position FROM onboarding_listings WHERE ${where.join(" AND ")}
    ), buckets AS (SELECT stage, count(*) AS n FROM matched GROUP BY stage)
    SELECT
      (SELECT jsonb_build_object(${counts}) FROM onboarding_listings) AS counts,
      COALESCE((SELECT jsonb_object_agg(stage, n) FROM buckets), '{}') AS "byStage",
      COALESCE((SELECT jsonb_agg(l.data - 'attachmentLinks' ORDER BY m.position, l.id)
        FROM matched m JOIN onboarding_listings l ON l.id = m.id
        WHERE m.position > $${args.length + 1} AND m.position <= $${args.length + 2}), '[]') AS listings
  `, [...args, offset, offset + limit]);
  return result;
}

async function detail(db: PoolClient, listing: Listing, before?: string) {
  // Metadata accompanies the first page only, never older activity pages.
  const { rows: [{ events, files }] } = await db.query(`SELECT
    ARRAY(SELECT data FROM onboarding_events WHERE listing_id = $1
      AND ($2::text IS NULL OR seq < (SELECT seq FROM onboarding_events WHERE id = $2 AND listing_id = $1))
      ORDER BY seq DESC LIMIT $3) AS events,
    ARRAY(SELECT data FROM onboarding_files WHERE listing_id = $1 AND $2::text IS NULL ORDER BY seq DESC) AS files`,
  [listing.id, before ?? null, eventPageSize + 1]);
  return { listing: before ? listingSummary(listing) : listing, files, events: events.slice(0, eventPageSize), more: events.length > eventPageSize };
}

async function applyBatch(db: PoolClient, command: ListingBatch, actor: TeamMember, people: TeamMember[]) {
  // Overlapping selections must lock their rows in the same order.
  const { rows } = await db.query(
    "SELECT data FROM onboarding_listings WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE",
    [command.listings.map(item => item.id)]);
  const plan = planListingBatch(command, rows.map(row => listingSchema.parse(row.data)), actor, people);
  if (plan.deleteIds) {
    await db.query("DELETE FROM onboarding_files WHERE listing_id = ANY($1::text[])", [plan.deleteIds]);
    await db.query("DELETE FROM onboarding_events WHERE listing_id = ANY($1::text[])", [plan.deleteIds]);
    await db.query("DELETE FROM onboarding_listings WHERE id = ANY($1::text[])", [plan.deleteIds]);
  } else {
    await db.query(`
      WITH changed AS (
        UPDATE onboarding_listings l SET data = edit.listing
        FROM jsonb_to_recordset($1::jsonb) AS edit(listing jsonb, event jsonb)
        WHERE l.id = edit.listing->>'id'
        RETURNING l.id, edit.event
      )
      INSERT INTO onboarding_events (listing_id, data) SELECT id, event FROM changed`,
    [JSON.stringify(plan.changes)]);
  }
  return { count: command.listings.length };
}

type RequestCommand = ListingRequest | FileMutation | {type:"download"; id:string; fileId:string};

async function execute(db: PoolClient, cookie: string, command: RequestCommand, uploads: File[] = []) {
  const writing = command.type !== "detail" && command.type !== "list" && command.type !== "download";
  // Match lockWorkspace's lock order before sessionViewer locks the employee.
  // Access changes exclude all CRM writes, including creates and restores.
  if (writing) await db.query("SELECT singleton FROM workspace FOR SHARE");
  const viewerId = await sessionViewer(db, cookie);
  const directory = command.type === "list" || "input" in command || (command.type === "archive" && !command.archived) ||
    (command.type === "batch" && command.action === "restore");
  const ids = [viewerId, ...("input" in command && command.input.assigneeId ? [command.input.assigneeId] : [])];
  const { rows } = await db.query<{data: Employee}>(`SELECT e.data FROM employees e
    WHERE ${activeEmployeeSql} ${directory ? "" : "AND e.id = ANY($1::text[])"}
    ORDER BY e.seq`, directory ? [] : [ids]);
  const people = rows.filter(row => canAccessOnboarding(row.data)).map(row => teamMemberSchema.parse(row.data));
  const actor = people.find(person => person.id === viewerId);
  if (!actor) throw new CastleError("You need access to Onboarding Team.", "FORBIDDEN", 403);
  if (command.type === "list") return { people, ...await search(db, command, people.map(person => person.id)) };
  if (command.type === "download") return readListingFile(db, command.id, command.fileId);
  if (command.type === "batch") return applyBatch(db, command, actor, people);

  let previous: Listing | undefined;
  if (command.type !== "create") {
    const { rows: [row] } = await db.query(
      "SELECT data FROM onboarding_listings WHERE id = $1" + (writing ? " FOR UPDATE" : ""), [command.id]);
    if (!row) throw missingListing();
    previous = listingSchema.parse(row.data);
    if (command.type === "detail") return detail(db, previous, command.before);
    if (command.type === "attach" || command.type === "removeFile") {
      if (previous.archived) throw new CastleError("Restore this listing before changing files.", "ARCHIVED", 409);
      const event = command.type === "attach"
        ? await storeListingFiles(db, previous.id, actor, uploads)
        : await removeListingFile(db, previous.id, actor, command.fileId);
      // File activity does not change the editable fields or their version.
      const listing = { ...previous, updatedAt: event.createdAt };
      await db.query("UPDATE onboarding_listings SET data = $1 WHERE id = $2", [listing, listing.id]);
      await db.query("INSERT INTO onboarding_events (listing_id, data) VALUES ($1, $2)", [listing.id, event]);
      return detail(db, listing);
    }
  }
  const { listing, event } = changeListing(command, previous, actor, people);
  if (previous) await db.query("UPDATE onboarding_listings SET data = $1 WHERE id = $2", [listing, listing.id]);
  else await db.query("INSERT INTO onboarding_listings (data) VALUES ($1)", [listing]);
  await db.query("INSERT INTO onboarding_events (listing_id, data) VALUES ($1, $2)", [listing.id, event]);
  if (uploads.length) {
    const added = await storeListingFiles(db, listing.id, actor, uploads);
    await db.query("INSERT INTO onboarding_events (listing_id, data) VALUES ($1, $2)", [listing.id, added]);
  }
  return detail(db, listing);
}

function listingFailure(error: unknown) {
  if (error instanceof Error && "constraint" in error && error.constraint === "onboarding_address") {
    return databaseFailure(duplicateAddress());
  }
  return databaseFailure(error);
}

// Reads also use POST to keep searches for an owner's phone or address out
// of URLs, browser history and request logs.
export async function onboarding(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") throw new CastleError("Onboarding Team is unavailable.", "NOT_FOUND", 404);
    const cookie = sessionCookie(request);
    const command = listingRequest.parse(await mutationBody(request));
    const result = await transaction(db => execute(db, cookie.value, command));
    return NextResponse.json(result, { headers });
  } catch (error) { return listingFailure(error); }
}

export async function onboardingFiles(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") throw new CastleError("Onboarding Team is unavailable.", "NOT_FOUND", 404);
    const cookie = sessionCookie(request);
    let command: RequestCommand;
    let files: File[] = [];
    if (request.method === "POST") {
      ({ command, files } = await parseListingUpload(request, cookie.value));
    } else if (request.method === "DELETE") {
      command = { type: "removeFile", ...fileReference.parse(await mutationBody(request)) };
    } else {
      command = { type: "download", ...fileReference.parse(Object.fromEntries(request.nextUrl.searchParams)) };
    }
    const result = await transaction(db => execute(db, cookie.value, command, files));
    return result instanceof Response ? result : NextResponse.json(result, { headers });
  } catch (error) { return listingFailure(error); }
}
