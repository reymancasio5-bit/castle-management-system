import "server-only";
import type { PoolClient } from "pg";
import { CastleError, type AccessEvent, type Employee } from "../domain";
import { redactMemberAccess } from "../delete-member";
import { deleteMemberListings } from "./access-listings";

// Runs inside the same locked transaction as the workspace changes and audit event.
export async function deleteMemberAccount(db: PoolClient, person: Employee, adminId: string) {
  const employeeId = person.id;
  // Prior events are paged separately and never appear in the workspace snapshot.
  const { rows } = await db.query<{ data: AccessEvent }>(`SELECT data FROM access_events
    WHERE data->>'actorId' = $1 OR data->>'targetId' = $1 OR lower(data->>'email') = $2
      OR (data->>'action' = 'Work reassigned' AND strpos(lower(data->>'detail'), $2) > 0)`,
  [employeeId, person.email.toLowerCase()]);
  if (rows.length) {
    const events = rows.map(row => row.data);
    events.forEach(event => redactMemberAccess(event, person));
    await db.query(`UPDATE access_events e SET data = edit.value
      FROM jsonb_array_elements($1::jsonb) edit WHERE e.id = edit.value->>'id'`, [JSON.stringify(events)]);
  }
  await deleteMemberListings(db, employeeId, adminId);
  await db.query("UPDATE board_files SET uploaded_by = NULL WHERE uploaded_by = $1", [employeeId]);
  await db.query(`UPDATE sop_documents SET uploaded_by = NULL, uploader_name = 'Deleted user'
    WHERE uploaded_by = $1`, [employeeId]);

  // Serialize against sends, invalidate cached histories and retire direct chat keys.
  await db.query(`UPDATE chat_conversations SET version = version + 1,
      direct_key = CASE WHEN kind = 'direct' THEN 'deleted:' || id::text END
    WHERE id IN (SELECT conversation_id FROM chat_members WHERE employee_id = $1)`, [employeeId]);
  // The membership FK cascades to messages. Preserve the shared history first.
  await db.query("UPDATE chat_messages SET sender_id = NULL WHERE sender_id = $1", [employeeId]);
  await db.query("DELETE FROM chat_reactions WHERE employee_id = $1", [employeeId]);
  await db.query("UPDATE chat_meetings SET responded = array_remove(responded, $1) WHERE $1 = ANY(responded)", [employeeId]);
  await db.query("DELETE FROM chat_members WHERE employee_id = $1", [employeeId]);
  // Sessions, recovery credentials, presence and per-member chat preferences are
  // removed with the account and its memberships.
  await db.query("DELETE FROM accounts WHERE employee_id = $1", [employeeId]);
  const result = await db.query(`DELETE FROM employees
    WHERE id = $1 AND role <> 'Administrator' AND data->>'accessStatus' = 'removed'`, [employeeId]);
  if (result.rowCount !== 1) throw new CastleError("This user is no longer removed.", "STALE_ACCESS", 409);
}
