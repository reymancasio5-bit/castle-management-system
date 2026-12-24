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
import { loadListingFile, requireListingFile } from "@/lib/server/listing-files";
import { generateAnswer, type AnswerInput } from "@/lib/server/openai";
import { databaseFailure, sessionCookie } from "@/lib/server/routes";

const requestLimits = { chat: 12, listing: 24, attachment: 6 };

export async function POST(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") {
      throw new CastleError("The assistant requires Castle sign in.", "AI_NOT_CONFIGURED", 503);
    }
    const cookie = sessionCookie(request);
    const command = aiRequest.parse(await mutationBody(request, 64 * 1024));
    const pages = command.type === "chat" ? ["assistant"] as const : ["assistant", "onboarding"] as const;
    const today = onboardingToday();
    const context = await transaction<AnswerInput>(async db => {
      const viewerId = await sessionViewer(db, cookie.value, ...pages);
      await limitAttempts("ai:" + command.type + ":" + viewerId, requestLimits[command.type], db);
      await limitAttempts("ai:all", 120, db);
      if (command.type === "chat") {
        const workspace = workspaceContext(scopedWorkspace(await loadWorkspace(db), viewerId), today);
        return { type: "chat", workspace, previousTurns: command.history, message: command.message };
      }
      const { rows } = await db.query("SELECT data FROM onboarding_listings WHERE id = $1", [command.id]);
      if (!rows.length) throw missingListing();
      const item = listingSchema.parse(rows[0].data);
      if (command.type === "attachment") {
        const file = await loadListingFile(db, command.id, command.fileId);
        return { type: "attachment", listing: listingContext(item, today), file };
      }
      if (item.version !== command.version || item.archived || item.stage === "Live") {
        throw new CastleError("Reopen the active listing to review its latest changes.", "STALE_LISTING", 409);
      }
      return { type: "listing", listing: listingContext(item, today) };
    });
    // No database connection or lock is held during the provider request.
    const answer = await generateAnswer(context, request.signal);
    await transaction(async db => {
      await sessionViewer(db, cookie.value, ...pages);
      if (command.type === "attachment") await requireListingFile(db, command.id, command.fileId);
    });
    return NextResponse.json(answer, { headers });
  } catch (error) {
    return databaseFailure(error);
  }
}
