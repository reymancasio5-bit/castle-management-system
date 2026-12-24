import { type NextRequest, NextResponse } from "next/server";
import { CastleError } from "@/lib/domain";
import { boundedBody, headers } from "@/lib/gateway";
import { duplicateAddress } from "@/lib/onboarding";
import { receiveListing, unauthorized } from "@/lib/server/n8n";
import { databaseFailure, requireSecureTransport } from "@/lib/server/routes";

// A machine credential restricted to listing creation. No Castle session or
// administrator API is accepted as a substitute for the webhook key.
export async function POST(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") throw new CastleError("Webhook unavailable.", "NOT_FOUND", 404);
    requireSecureTransport(request);
    const key = request.headers.get("x-castle-webhook-key");
    if (!key || !/^cwh_[A-Za-z0-9_-]{43}$/.test(key)) throw unauthorized();
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new CastleError("Send JSON to this webhook.", "INVALID_CONTENT_TYPE", 415);
    }
    const body = await boundedBody(request, 16 * 1024);
    let payload: unknown;
    try { payload = JSON.parse(body.toString("utf8")); }
    catch { throw new CastleError("Invalid JSON.", "INVALID_JSON"); }
    const result = await receiveListing(key, payload);
    return NextResponse.json(result, { headers, status: result.status === "created" ? 201 : 200 });
  } catch (error) {
    if (error instanceof Error && "constraint" in error && error.constraint === "onboarding_address") {
      return databaseFailure(duplicateAddress());
    }
    return databaseFailure(error);
  }
}
