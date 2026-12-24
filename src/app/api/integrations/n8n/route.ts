import { type NextRequest, NextResponse } from "next/server";
import { CastleError } from "@/lib/domain";
import { headers, mutationBody } from "@/lib/gateway";
import { n8nCommand } from "@/lib/n8n";
import { integrationSettings } from "@/lib/server/n8n";
import { databaseFailure, sessionCookie } from "@/lib/server/routes";

async function settings(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") {
      throw new CastleError("Integrations require Castle sign in.", "NOT_FOUND", 404);
    }
    const cookie = sessionCookie(request);
    const command = request.method === "POST" ? n8nCommand.parse(await mutationBody(request, 1024)) : undefined;
    return NextResponse.json(await integrationSettings(cookie.value, command), { headers });
  } catch (error) {
    return databaseFailure(error);
  }
}

export { settings as GET, settings as POST };
