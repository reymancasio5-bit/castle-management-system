import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { CastleError, commandSchema } from "../domain";
import { failure, headers, mutationBody } from "../gateway";
import { applyWorkspaceCommand, scopedWorkspace } from "../workspace";
import { authenticate, endMessaging, invalidateMemberSessions, sessionViewer } from "./auth";
import { checkListingCount, hasWorkAction } from "../member-access";
import { countOpenListings, transferListings } from "./access-listings";
import { loadWorkspace, lockWorkspace, saveWorkspace, transaction } from "./database";
import { downloadFile, removeUnlinkedFiles, uploadFiles, validateFileCommand } from "./files";
import { deletesItems } from "../file-links";

export function requireSecureTransport(request: NextRequest) {
  const secure = request.nextUrl.protocol === "https:";
  const host = request.headers.get("host") ?? request.nextUrl.host;
  if (!secure && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) {
    throw new CastleError("Open Castle on localhost or use HTTPS.", "HTTPS_REQUIRED", 403);
  }
  return secure;
}

export function sessionCookie(request: NextRequest) {
  const secure = requireSecureTransport(request);
  const name = secure ? "__Host-castle_session" : "castle_local_session";
  return { secure, name, value: request.cookies.get(name)?.value ?? "" };
}

export function databaseFailure(error: unknown) {
  if (error instanceof Error && !(error instanceof CastleError)) {
    const code = "code" in error ? error.code : undefined;
    if (code === "22P05" || code === "22P02" || code === "22021") {
      return failure(new CastleError("Remove unsupported characters from the request.", "INVALID_TEXT"));
    }
    if (code === "42P01" || code === "42703") {
      return failure(new CastleError("Run npm run db:migrate to prepare the Castle database.", "SETUP_ERROR", 503));
    }
    if (code || error.message.includes("connection timeout")) {
      // Never log connection strings, query parameters, cookies or database details.
      console.error("Castle PostgreSQL request failed", code ?? "timeout");
      return failure(new CastleError("Castle could not complete the database request. Reload and try again.", "DATABASE_ERROR", 503));
    }
  }
  return failure(error);
}

export async function postgresWorkspace(request: NextRequest) {
  try {
    const cookie = sessionCookie(request);
    const command = request.method === "POST" ? commandSchema.parse(await mutationBody(request)) : undefined;
    const workspace = await transaction(async db => {
      if (command) await lockWorkspace(db);
      const viewerId = await sessionViewer(db, cookie.value);
      const state = await loadWorkspace(db);
      if (!command) return scopedWorkspace(state, viewerId);
      const next = applyWorkspaceCommand(state, viewerId, command);
      validateFileCommand(state, command);
      if (hasWorkAction(command)) {
        checkListingCount(command, await countOpenListings(db, command.employeeId));
        if (command.toId) {
          const member = (id: string) => state.employees.find(p => p.id === id)!;
          const moved = await transferListings(db, member(command.employeeId), member(command.toId), member(viewerId));
          checkListingCount(command, moved);
        }
      }
      const saved = await saveWorkspace(db, state, next, command);
      if (command.type === "deactivateMember" || command.type === "removeMember" || command.type === "revokeAdministrator") {
        await invalidateMemberSessions(db, command.employeeId);
      } else if (command.type === "setPageAccess" && command.pageAccess.messages === false &&
        state.employees.find(p => p.id === command.employeeId)?.pageAccess?.messages !== false) {
        await endMessaging(db, command.employeeId);
      }
      if (command.type === "setBoardCell" || command.type === "setBoardColumns" || deletesItems(command)) {
        await removeUnlinkedFiles(db, state, saved);
      }
      if (command.type === "revokeInvitation") {
        await db.query("DELETE FROM invitation_tokens WHERE invitation_id = $1", [command.invitationId]);
      }
      return scopedWorkspace(saved, viewerId);
    });
    return NextResponse.json({ mode: "api", localAuth: true, workspace }, { headers });
  } catch (error) { return databaseFailure(error); }
}

export const postgresFiles = (request: NextRequest) => fileRoute(request, "board");
export const postgresUpdateFiles = (request: NextRequest) => fileRoute(request, "update");

async function fileRoute(request: NextRequest, target: "board" | "update") {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") throw new CastleError("File storage is unavailable.", "NOT_FOUND", 404);
    const cookie = sessionCookie(request);
    if (request.method !== "POST") return await downloadFile(request, cookie.value);
    const workspace = await uploadFiles(request, cookie.value, target);
    return NextResponse.json({ mode: "api", localAuth: true, workspace }, { headers });
  } catch (error) { return databaseFailure(error); }
}

export async function postgresAuth(request: NextRequest, mode?: string) {
  try {
    if (mode !== "postgres") throw new CastleError("Castle sign-in is unavailable in this mode.", "NOT_FOUND", 404);
    const cookie = sessionCookie(request);
    const result = await authenticate(await mutationBody(request), cookie.value);
    if (!("session" in result)) return NextResponse.json(result, { headers });
    const response = NextResponse.json({ ok: true }, { headers });
    response.cookies.set(cookie.name, result.session, {
      secure: cookie.secure, httpOnly: true, sameSite: "lax", path: "/",
      maxAge: result.maxAge,
    });
    return response;
  } catch (error) { return databaseFailure(error); }
}
