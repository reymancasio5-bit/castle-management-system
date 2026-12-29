import "server-only";
import type { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { CastleError } from "../domain";
import { boundedBody, requireMutation } from "../gateway";
import {
  attachRequest, fileEvent, listingFile, listingUploadBytes, listingUploadCount, validateListingFiles, type ListingFile,
} from "../listing-files";
import { listingRequest, type TeamMember } from "../onboarding";
import { attachmentResponse } from "./files";

function missingFile() {
  return new CastleError("This listing file is unavailable.", "NOT_FOUND", 404);
}

export async function parseListingUpload(request: NextRequest, cookie: string) {
  requireMutation(request, "multipart/form-data");
  if (!cookie) throw new CastleError("Sign in to upload files.", "SIGN_IN_REQUIRED", 401);
  // Reserve space for the listing and its URLs in the same atomic upload.
  const bytes = await boundedBody(request, listingUploadBytes + 640 * 1024);
  const data = await new Response(bytes, {
    headers: { "Content-Type": request.headers.get("content-type")! },
  }).formData().catch(() => { throw new CastleError("Invalid upload.", "INVALID_UPLOAD"); });
  const raw = data.get("command");
  if (typeof raw !== "string" || data.getAll("command").length !== 1 ||
      [...data.keys()].some(key => key !== "command" && key !== "files")) {
    throw new CastleError("Send one listing command with its files.", "INVALID_UPLOAD");
  }
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { throw new CastleError("Invalid listing command.", "INVALID_JSON"); }
  const command = attachRequest.safeParse(value).data ?? listingRequest.parse(value);
  if (command.type !== "create" && command.type !== "update" && command.type !== "attach") {
    throw new CastleError("Choose a listing to attach files to.", "INVALID_UPLOAD");
  }
  const files = z.array(z.file()).min(1).max(listingUploadCount).parse(data.getAll("files"));
  validateListingFiles(files);
  return { command, files };
}

// Only call these helpers after checking current CRM access. Writes additionally
// hold the listing row lock or run inside the transaction creating the listing.
export async function storeListingFiles(db: PoolClient, id: string, actor: TeamMember, files: File[]) {
  const metadata = files.map(file => listingFile(file, actor));
  const args: (string | ListingFile | Buffer)[] = [id];
  const rows = [];
  for (const [index, file] of files.entries()) {
    const end = args.push(metadata[index], Buffer.from(await file.arrayBuffer()));
    rows.push("($1, $" + (end - 1) + ", $" + end + ")");
  }
  await db.query("INSERT INTO onboarding_files (listing_id, data, contents) VALUES " + rows.join(", "), args);
  return fileEvent("attach", metadata, actor);
}

export async function removeListingFile(db: PoolClient, id: string, actor: TeamMember, fileId: string) {
  const { rows: [row] } = await db.query<{data: ListingFile}>(
    "DELETE FROM onboarding_files WHERE listing_id = $1 AND id = $2 RETURNING data", [id, fileId]);
  if (!row) throw missingFile();
  return fileEvent("removeFile", [row.data], actor);
}

export async function loadListingFile(db: PoolClient, id: string, fileId: string) {
  const { rows: [row] } = await db.query<{ name: string; contents: Buffer<ArrayBuffer> }>(
    "SELECT data->>'name' AS name, contents FROM onboarding_files WHERE listing_id = $1 AND id = $2", [id, fileId]);
  if (!row) throw missingFile();
  return row;
}

export async function readListingFile(db: PoolClient, id: string, fileId: string) {
  const row = await loadListingFile(db, id, fileId);
  return attachmentResponse(row.name, row.contents);
}

export async function requireListingFile(db: PoolClient, id: string, fileId: string) {
  const result = await db.query("SELECT 1 FROM onboarding_files WHERE listing_id = $1 AND id = $2", [id, fileId]);
  if (!result.rowCount) throw missingFile();
}
