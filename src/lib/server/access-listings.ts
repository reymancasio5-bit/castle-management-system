import "server-only";
import type { PoolClient } from "pg";
import { deletedMemberId, type Employee } from "../domain";
import { detachListingMember, listingTransferText } from "../member-transfer";
import type { Listing } from "../onboarding";

const openListings = "assignee_id = $1 AND NOT archived AND stage <> 'Live'";

export async function countOpenListings(db: PoolClient, employeeId: string): Promise<number> {
  const { rows: [result] } = await db.query<{count: number}>(
    `SELECT count(*)::integer AS count FROM onboarding_listings WHERE ${openListings}`, [employeeId]);
  return result.count;
}

// Access commands hold lockWorkspace throughout the count, transfer and workspace save.
// Ordinary CRM writers acquire a shared workspace lock before checking eligibility.
export async function transferListings(db: PoolClient, from: Employee, to: Employee, actor: Employee): Promise<number> {
  if (!await countOpenListings(db, from.id)) return 0;
  const text = listingTransferText(from, to, actor);
  const { rowCount } = await db.query(`
    WITH moved AS (
      UPDATE onboarding_listings SET data = data || jsonb_build_object(
        'assigneeId', $2::text, 'version', (data->>'version')::integer + 1, 'updatedAt', $3::text)
      WHERE ${openListings} RETURNING id
    )
    INSERT INTO onboarding_events (listing_id, data)
    SELECT id, jsonb_build_object('id', gen_random_uuid(), 'kind', 'Activity', 'createdAt', $3::text,
      'actorId', $4::text, 'actorName', $5::text, 'text', $6::text) FROM moved`,
  [from.id, to.id, new Date().toISOString(), actor.id, actor.name, text]);
  return rowCount ?? 0;
}

// The caller holds the workspace lock, so a concurrent edit cannot restore a
// deleted reference. Only structured assignments change, never free text.
export async function deleteMemberListings(db: PoolClient, employeeId: string, adminId: string) {
  const { rows } = await db.query<{ data: Listing }>(`
    SELECT data FROM onboarding_listings WHERE assignee_id = $1 OR
      jsonb_path_exists(data->'plan', '$.** ? (@ == $id)', jsonb_build_object('id', $1::text))`, [employeeId]);
  const now = new Date().toISOString();
  const changed = rows.map(row => row.data).filter(item => detachListingMember(item, employeeId, adminId, now));
  if (changed.length) {
    await db.query(`UPDATE onboarding_listings l SET data = edit.value
      FROM jsonb_array_elements($1::jsonb) edit WHERE l.id = edit.value->>'id'`, [JSON.stringify(changed)]);
  }
  const author = { actorId: deletedMemberId, actorName: "Deleted user" };
  await db.query("UPDATE onboarding_events SET data = data || $2::jsonb WHERE actor_id = $1", [employeeId, author]);
  await db.query("UPDATE onboarding_files SET data = data || $2::jsonb WHERE uploaded_by = $1", [employeeId, author]);
}
