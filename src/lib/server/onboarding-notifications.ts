import "server-only";
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { CastleError, type Employee } from "../domain";
import { headers, mutationBody } from "../gateway";
import { alertActionSchema, applyAlertReads } from "../listing-alert-reads";
import { listingSchema, teamMemberSchema } from "../onboarding";
import { listingAlerts } from "../onboarding-alerts";
import { onboardingToday } from "../onboarding-plan";
import { canAccessOnboarding } from "../teams";
import { activeEmployeeSql, sessionViewer } from "./auth";
import { lockWorkspace, transaction } from "./database";
import { databaseFailure, sessionCookie } from "./routes";

export async function onboardingNotifications(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") throw new CastleError("Onboarding alerts unavailable.", "NOT_FOUND", 404);
    const cookie = sessionCookie(request);
    const action = request.method === "POST" ? alertActionSchema.parse(await mutationBody(request)) : undefined;
    const result = await transaction(async db => {
      if (action) await lockWorkspace(db);
      const viewerId = await sessionViewer(db, cookie.value, "onboarding");
      if (action && action.viewerId !== viewerId) throw new CastleError("Your session changed.", "FORBIDDEN", 403);
      const { rows } = await db.query<{ data: Employee; reads: string[] | null }>(`
        SELECT data - 'listingAlertReads' AS data,
          CASE WHEN id = $1 THEN data->'listingAlertReads' END AS reads
        FROM employees e WHERE ${activeEmployeeSql} ORDER BY seq`, [viewerId]);
      const people = rows.filter(row => canAccessOnboarding(row.data)).map(row => teamMemberSchema.parse(row.data));
      const previous = rows.find(row => row.data.id === viewerId)?.reads ?? [];
      const listings = await db.query("SELECT data FROM onboarding_listings WHERE NOT archived");
      const items = listingAlerts(listings.rows.map(row => listingSchema.parse(row.data)), people, viewerId, onboardingToday());
      // Never copy an address, issue, checklist or even a listing ID to an employee's profile.
      const { alerts, reads } = applyAlertReads(items, viewerId, previous, action,
        id => createHash("sha256").update(id).digest("base64url"));
      if (action) {
        await db.query("UPDATE employees SET data = jsonb_set(data, '{listingAlertReads}', $2::jsonb) WHERE id = $1",
          [viewerId, JSON.stringify(reads)]);
      }
      return { viewerId, alerts };
    });
    return NextResponse.json(result, { headers });
  } catch (error) { return databaseFailure(error); }
}
