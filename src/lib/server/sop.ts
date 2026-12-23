import "server-only";
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { CastleError, type Employee } from "../domain";
import { boundedBody, headers, requireMutation } from "../gateway";
import { fullPage } from "../page-access";
import { assertSopPdf, sopFileInfo, sopMaxBytes } from "../sop";
import { sessionViewer } from "./auth";
import { transaction } from "./database";
import { databaseFailure, sessionCookie } from "./routes";
import { convertDocxToPdf } from "./sop-convert";

const metadata = `id, title, filename, source, size, uploader_name AS "uploadedBy", created_at AS "createdAt"`;
const unavailable = () => new CastleError("This SOP is unavailable.", "NOT_FOUND", 404);

async function member(db: PoolClient, cookie: string, writing: boolean) {
  const id = await sessionViewer(db, cookie, "sop");
  const { rows: [{ data }] } = await db.query<{ data: Employee }>("SELECT data FROM employees WHERE id = $1", [id]);
  const canManage = fullPage(data, "sop");
  if (writing && !canManage) throw new CastleError("You need permission to manage SOPs.", "FORBIDDEN", 403);
  return { id, name: data.name, canManage };
}

async function prepareDocument(request: NextRequest, conversionOnly = false) {
  const body = await boundedBody(request, sopMaxBytes + 65536);
  const form = await new Response(body, {
    headers: { "Content-Type": request.headers.get("content-type")! },
  }).formData().catch(() => { throw new CastleError("Invalid document upload.", "INVALID_UPLOAD"); });
  const file = form.get("file");
  const title = form.get("title");
  if (!(file instanceof File) || form.getAll("file").length !== 1 ||
      (title !== null && typeof title !== "string") || form.getAll("title").length > 1 ||
      [...form.keys()].some(key => key !== "file" && key !== "title")) {
    throw new CastleError("Choose one file and an optional document title.", "INVALID_UPLOAD");
  }
  const info = sopFileInfo(file, title ?? undefined);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (conversionOnly && info.source !== "docx") {
    throw new CastleError("Choose a Word .docx file to convert.", "INVALID_FORMAT", 415);
  }
  const contents = info.source === "docx" ? await convertDocxToPdf(bytes) : bytes;
  assertSopPdf(contents);
  return { ...info, contents };
}

function pdfResponse(filename: string, contents: Buffer, download: boolean) {
  const name = encodeURIComponent(filename.replace(/\.(docx|pdf)$/i, ".pdf"))
    .replace(/['()*]/g, char => "%" + char.charCodeAt(0).toString(16));
  const bytes = contents.buffer instanceof ArrayBuffer
    ? new Uint8Array(contents.buffer, contents.byteOffset, contents.byteLength)
    : Uint8Array.from(contents);
  return new Response(bytes, { headers: {
    ...headers, "Content-Type": "application/pdf", "Content-Length": String(contents.byteLength),
    "Content-Disposition": (download ? "attachment" : "inline") + "; filename*=UTF-8''" + name,
    "Content-Security-Policy": "frame-ancestors 'self'; script-src 'none'; base-uri 'none'; form-action 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
  } });
}

async function upload(request: NextRequest, cookie: string) {
  requireMutation(request, "multipart/form-data");
  // Do not keep an employee row locked during conversion. Check again at
  // publication in case the uploading account lost access in the meantime.
  await transaction(db => member(db, cookie, true));
  const { title, filename, source, contents } = await prepareDocument(request);
  return transaction(async db => {
    const actor = await member(db, cookie, true);
    const { rows: [document] } = await db.query(`INSERT INTO sop_documents
      (id, title, filename, source, contents, uploaded_by, uploader_name)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${metadata}`,
    [randomUUID(), title, filename, source, contents, actor.id, actor.name]);
    return NextResponse.json({ document }, { status: 201, headers });
  });
}

export async function sop(request: NextRequest) {
  try {
    if (process.env.CASTLE_DATA_MODE !== "postgres") throw unavailable();
    const { value: cookie } = sessionCookie(request);
    if (request.method === "POST") return await upload(request, cookie);
    const deleting = request.method === "DELETE";
    if (deleting) requireMutation(request, "application/json");
    const query = request.nextUrl.searchParams;
    return await transaction(async db => {
      const { canManage } = await member(db, cookie, deleting);
      if (!deleting && !query.has("id")) {
        const { rows: documents } = await db.query(
          `SELECT ${metadata} FROM sop_documents ORDER BY created_at DESC, id DESC`);
        return NextResponse.json({ documents, canManage }, { headers });
      }
      const id = z.uuid().parse(query.get("id"));
      if (deleting) {
        const result = await db.query("DELETE FROM sop_documents WHERE id = $1", [id]);
        if (!result.rowCount) throw unavailable();
        return NextResponse.json({ ok: true }, { headers });
      }
      const { rows: [file] } = await db.query("SELECT filename, contents FROM sop_documents WHERE id = $1", [id]);
      if (!file) throw unavailable();
      return pdfResponse(file.filename, file.contents, query.get("download") === "1");
    });
  } catch (error) { return databaseFailure(error); }
}

export async function convertDemoSop(request: NextRequest) {
  try {
    if ((process.env.CASTLE_DATA_MODE ?? "demo") !== "demo") throw unavailable();
    requireMutation(request, "multipart/form-data");
    const { filename, contents } = await prepareDocument(request, true);
    return pdfResponse(filename, contents, false);
  } catch (error) { return databaseFailure(error); }
}
