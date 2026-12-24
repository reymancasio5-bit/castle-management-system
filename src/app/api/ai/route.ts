import { type NextRequest, NextResponse } from "next/server";
import { aiRequest } from "@/lib/ai";
import { listingContext, workspaceContext } from "@/lib/ai-context";
import { CastleError } from "@/lib/domain";
import { headers, mutationBody } from "@/lib/gateway";
import { listingSchema, missingListing } from "@/lib/onboarding";
import { onboardingToday } from "@/lib/onboarding-plan";
import { scopedWorkspace } from "@/lib/workspace";
import { limitAttempts, sessionViewer } from "@/lib/server/auth";
import { loadWorkspace, transaction } from "@/lib/server/database";
import { generateAnswer } from "@/lib/server/openai";
import { databaseFailure, sessionCookie } from "@/lib/server/routes";

export async function POST(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") {
      throw new CastleError("The assistant requires Castle sign in.", "AI_NOT_CONFIGURED", 503);
    }
    const cookie = sessionCookie(request);
    const command = aiRequest.parse(await mutationBody(request, 64 * 1024));
    const listing = command.type === "listing";
    const pages = listing ? ["assistant", "onboarding"] as const : ["assistant"] as const;
    const today = onboardingToday();
    const context = await transaction(async db => {
      const viewerId = await sessionViewer(db, cookie.value, ...pages);
      await limitAttempts("ai:" + command.type + ":" + viewerId, listing ? 24 : 12, db);
      await limitAttempts("ai:all", 120, db);
      if (command.type === "chat") {
        return workspaceContext(scopedWorkspace(await loadWorkspace(db), viewerId), today);
      }
      const { rows } = await db.query("SELECT data FROM onboarding_listings WHERE id = $1", [command.id]);
      if (!rows.length) throw missingListing();
      const item = listingSchema.parse(rows[0].data);
      if (item.version !== command.version || item.archived || item.stage === "Live") {
        throw new CastleError("Reopen the active listing to review its latest changes.", "STALE_LISTING", 409);
      }
      return listingContext(item, today);
    });
    // No database connection or lock is held during the provider request.
    const answer = await generateAnswer(command, context, request.signal);
    await transaction(db => sessionViewer(db, cookie.value, ...pages));
    return NextResponse.json(answer, { headers });
  } catch (error) {
    return databaseFailure(error);
  }
}
