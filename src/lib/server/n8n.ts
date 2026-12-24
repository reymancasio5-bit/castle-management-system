import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { intakeListing } from "../airtable-intake";
import { CastleError, type Employee } from "../domain";
import type { N8nCommand, N8nSettings } from "../n8n";
import { changeListing, teamMemberSchema } from "../onboarding";
import { canAccessOnboarding } from "../teams";
import { activeEmployeeSql, limitAttempts, requireAdministrator } from "./auth";
import { transaction } from "./database";

const digest = (key: string) => createHash("sha256").update(key).digest();
const invalidSpecialist = () => new CastleError(
  "Select an active onboarding specialist in the n8n settings.", "INVALID_ASSIGNEE", 409,
);
const stale = () => new CastleError("The n8n connection changed. Refresh the settings and try again.", "STALE_INTEGRATION", 409);
export const unauthorized = () => new CastleError("Invalid webhook credential.", "UNAUTHORIZED", 401);

async function specialists(db: PoolClient) {
  const { rows } = await db.query<{ data: Employee }>(
    `SELECT e.data FROM employees e WHERE ` + activeEmployeeSql + " ORDER BY e.seq",
  );
  return rows.filter(row => canAccessOnboarding(row.data)).map(row => teamMemberSchema.parse(row.data));
}

export async function integrationSettings(session: string, command?: N8nCommand): Promise<N8nSettings> {
  return transaction(async db => {
    // Use the workspace lock order shared with membership and onboarding writes.
    if (command) await db.query("SELECT singleton FROM workspace FOR SHARE");
    await requireAdministrator(db, session);
    const people = await specialists(db);
    let key: string | undefined;
    if (command?.type === "disconnect") {
      await db.query("DELETE FROM airtable_intake WHERE singleton");
    } else if (command) {
      if (!people.some(person => person.id === command.assigneeId)) throw invalidSpecialist();
      if (command.type === "assign") {
        const result = await db.query("UPDATE airtable_intake SET assignee_id = $1 WHERE singleton", [command.assigneeId]);
        if (!result.rowCount) throw stale();
      } else {
        key = "cwh_" + randomBytes(32).toString("base64url");
        const result = await db.query(command.type === "connect"
          ? "INSERT INTO airtable_intake (key_hash, assignee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING"
          : "UPDATE airtable_intake SET key_hash = $1, assignee_id = $2, last_received_at = NULL WHERE singleton",
        [digest(key), command.assigneeId]);
        if (!result.rowCount) throw stale();
      }
    }
    const { rows: [row] } = await db.query("SELECT assignee_id, last_received_at FROM airtable_intake WHERE singleton");
    return {
      configured: !!row, assigneeId: row?.assignee_id ?? "", lastReceivedAt: row?.last_received_at?.toISOString() ?? null,
      people: people.map(({ id, name }) => ({ id, name })), ...(key ? { key } : {}),
    };
  });
}

export async function receiveListing(key: string, payload: unknown) {
  return transaction(async db => {
    await db.query("SELECT singleton FROM workspace FOR SHARE");
    // Serialize delivery with rotation, reassignment and disconnect. Never
    // expose the credential through workspace snapshots or database logs.
    const { rows: [config] } = await db.query("SELECT key_hash, assignee_id FROM airtable_intake WHERE singleton FOR UPDATE");
    if (!config || !timingSafeEqual(config.key_hash, digest(key))) throw unauthorized();
    await limitAttempts("n8n:airtable", 300, db);
    if (!config.assignee_id) throw invalidSpecialist();
    const { baseId, tableId, recordId, input } = intakeListing(payload, config.assignee_id);
    const receipt = await db.query(
      "INSERT INTO airtable_intake_receipts (base_id, table_id, record_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [baseId, tableId, recordId],
    );
    if (receipt.rowCount) {
      const people = await specialists(db);
      const actor = people.find(person => person.id === input.assigneeId);
      if (!actor) throw invalidSpecialist();
      const { listing, event } = changeListing({ type: "create", input }, undefined, actor, people);
      event.text = "Created listing in Intake automatically from Airtable via n8n";
      await db.query("INSERT INTO onboarding_listings (data) VALUES ($1)", [listing]);
      await db.query("INSERT INTO onboarding_events (listing_id, data) VALUES ($1, $2)", [listing.id, event]);
    }
    await db.query("UPDATE airtable_intake SET last_received_at = clock_timestamp() WHERE singleton");
    return { status: receipt.rowCount ? "created" : "duplicate" };
  });
}
