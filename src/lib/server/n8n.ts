import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { intakeListing } from "../airtable-intake";
import { CastleError } from "../domain";
import type { N8nCommand, N8nSettings } from "../n8n";
import { airtableActor, changeListing } from "../onboarding";
import { limitAttempts, requireAdministrator } from "./auth";
import { transaction } from "./database";

const digest = (key: string) => createHash("sha256").update(key).digest();
const stale = () => new CastleError("The n8n connection changed. Refresh the settings and try again.", "STALE_INTEGRATION", 409);
export const unauthorized = () => new CastleError("Invalid webhook credential.", "UNAUTHORIZED", 401);

export async function integrationSettings(session: string, command?: N8nCommand): Promise<N8nSettings> {
  return transaction(async db => {
    // Use the workspace lock order shared with membership and onboarding writes.
    if (command) await db.query("SELECT singleton FROM workspace FOR SHARE");
    await requireAdministrator(db, session);
    let key: string | undefined;
    if (command?.type === "disconnect") {
      await db.query("DELETE FROM airtable_intake WHERE singleton");
    } else if (command) {
      key = "cwh_" + randomBytes(32).toString("base64url");
      const result = await db.query(command.type === "connect"
        ? "INSERT INTO airtable_intake (key_hash) VALUES ($1) ON CONFLICT DO NOTHING"
        : "UPDATE airtable_intake SET key_hash = $1, last_received_at = NULL WHERE singleton",
      [digest(key)]);
      if (!result.rowCount) throw stale();
    }
    const { rows: [row] } = await db.query("SELECT last_received_at FROM airtable_intake WHERE singleton");
    return {
      configured: !!row, lastReceivedAt: row?.last_received_at?.toISOString() ?? null, ...(key ? { key } : {}),
    };
  });
}

export async function receiveListing(key: string, payload: unknown) {
  return transaction(async db => {
    await db.query("SELECT singleton FROM workspace FOR SHARE");
    // Serialize delivery with rotation and disconnect. Never
    // expose the credential through workspace snapshots or database logs.
    const { rows: [config] } = await db.query("SELECT key_hash FROM airtable_intake WHERE singleton FOR UPDATE");
    if (!config || !timingSafeEqual(config.key_hash, digest(key))) throw unauthorized();
    await limitAttempts("n8n:airtable", 300, db);
    const { baseId, tableId, recordId, input } = intakeListing(payload);
    const receipt = await db.query(
      "INSERT INTO airtable_intake_receipts (base_id, table_id, record_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [baseId, tableId, recordId],
    );
    if (receipt.rowCount) {
      const { listing, event } = changeListing({ type: "create", input }, undefined, airtableActor, []);
      event.text = "Created listing in Intake automatically from Airtable via n8n";
      await db.query("INSERT INTO onboarding_listings (data) VALUES ($1)", [listing]);
      await db.query("INSERT INTO onboarding_events (listing_id, data) VALUES ($1, $2)", [listing.id, event]);
    }
    await db.query("UPDATE airtable_intake SET last_received_at = clock_timestamp() WHERE singleton");
    return { status: receipt.rowCount ? "created" : "duplicate" };
  });
}
