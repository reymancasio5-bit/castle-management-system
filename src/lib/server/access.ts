import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { accessQuery, accessEvent, CastleError } from "../domain";
import { headers, mutationBody } from "../gateway";
import { countOpenListings } from "./access-listings";
import { sessionViewer } from "./auth";
import { transaction } from "./database";
import { databaseFailure, sessionCookie } from "./routes";

export async function access(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") {
      throw new CastleError("Member access is unavailable in this mode.", "NOT_FOUND", 404);
    }
    const cookie = sessionCookie(request);
    const command = accessQuery.parse(await mutationBody(request));
    const result = await transaction(async db => {
      const id = await sessionViewer(db, cookie.value);
      const admin = await db.query("SELECT 1 FROM employees WHERE id = $1 AND role = 'Administrator'", [id]);
      if (!admin.rowCount) throw new CastleError("Only administrators can manage access.", "FORBIDDEN", 403);
      if (command.type === "preview") return { listings: await countOpenListings(db, command.employeeId) };
      const { rows } = await db.query(`SELECT seq, data FROM access_events
        WHERE seq < COALESCE($1::bigint, 9223372036854775807) ORDER BY seq DESC LIMIT 31`, [command.before]);
      return {
        events: rows.slice(0, 30).map(row => accessEvent.parse(row.data)),
        next: rows.length > 30 ? String(rows[29].seq) : undefined,
      };
    });
    return NextResponse.json(result, { headers });
  } catch (error) { return databaseFailure(error); }
}
