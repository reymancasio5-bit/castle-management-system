import "server-only";
import type { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { CastleError } from "../domain";
import { boundedBody, requireMutation } from "../gateway";
import { validateListingFiles } from "../listing-files";
import { chatFileBytes, chatFileCount } from "../messenger";
import { sessionViewer } from "./auth";
import { transaction } from "./database";
import { attachmentResponse } from "./files";
import { databaseFailure, sessionCookie } from "./routes";

export function messengerSession(request: NextRequest) {
  if (process.env.CASTLE_DATA_MODE !== "postgres") {
    throw new CastleError("Messenger is unavailable in this mode.", "NOT_FOUND", 404);
  }
  return sessionCookie(request).value;
}

export async function parseMessageUpload(request: NextRequest, cookie: string) {
  requireMutation(request, "multipart/form-data");
  if (!cookie) throw new CastleError("Sign in to send files.", "SIGN_IN_REQUIRED", 401);
  const invalid = new CastleError("Send one message with its attachments.", "INVALID_UPLOAD");
  const data = await new Response(await boundedBody(request, chatFileBytes + 128 * 1024), {
    headers: { "Content-Type": request.headers.get("content-type")! },
  }).formData().catch(() => { throw invalid; });
  const raw = data.get("command");
  if (typeof raw !== "string" || data.getAll("command").length !== 1 ||
      [...data.keys()].some(key => key !== "files" && key !== "command")) throw invalid;
  let input: unknown;
  try { input = JSON.parse(raw); }
  catch { throw invalid; }
  const files = z.array(z.file()).min(1).max(chatFileCount).parse(data.getAll("files"));
  validateListingFiles(files);
  return { input, files };
}

// Do not trust the browser's reported type or filename for same-origin previews.
function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (/^GIF8[79]a$/.test(bytes.toString("latin1", 0, 6))) return "image/gif";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function storeMessageFiles(db: PoolClient, messageId: string, files: File[]) {
  if (!files.length) return;
  const values: (string | number | Buffer | null)[] = [messageId];
  const rows = [];
  for (const [position, file] of files.entries()) {
    const contents = Buffer.from(await file.arrayBuffer());
    const n = values.push(position, file.name.trim(), imageType(contents), contents);
    rows.push("($1, $" + (n - 3) + ", $" + (n - 2) + ", $" + (n - 1) + ", $" + n + ")");
  }
  await db.query("INSERT INTO chat_files(message_id, position, name, image_type, contents) VALUES " +
    rows.join(", "), values);
}

export async function messageFile(request: NextRequest) {
  try {
    const cookie = messengerSession(request);
    const id = z.uuid().parse(request.nextUrl.searchParams.get("id"));
    return await transaction(async db => {
      const viewer = await sessionViewer(db, cookie);
      const { rows: [file] } = await db.query(`
        SELECT f.name, f.image_type, f.contents FROM chat_files f
        JOIN chat_messages m ON m.id = f.message_id
        JOIN chat_members c ON c.conversation_id = m.conversation_id
        WHERE f.id = $1 AND c.employee_id = $2 AND m.deleted_at IS NULL`, [id, viewer]);
      if (!file) throw new CastleError("This file is unavailable.", "NOT_FOUND", 404);
      const response = attachmentResponse(file.name, file.contents);
      if (file.image_type && request.nextUrl.searchParams.get("inline") === "1") {
        response.headers.set("Content-Type", file.image_type);
        response.headers.set("Content-Disposition", "inline");
      }
      return response;
    });
  } catch (error) { return databaseFailure(error); }
}
