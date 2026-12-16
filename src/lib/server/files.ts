import "server-only";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { CastleError, commandSchema, type Command, type Workspace } from "../domain";
import { boundedBody, headers, requireMutation } from "../gateway";
import { applyWorkspaceCommand, scopedWorkspace } from "../workspace";
import { readAttachments } from "../workspace-lists";
import { loadWorkspace, lockWorkspace, saveWorkspace, transaction } from "./database";
import { sessionViewer } from "./auth";

const uploadLimit = 10 * 1024 * 1024;
type Update = Extract<Command, { type: "postUpdate" }>;
type Upload = { key: string; name: string; file: File };

function links(state: Workspace) {
  const keys = new Set<string>();
  for (const board of Object.values(state.boards)) {
    // Saved Files variants must survive cleanup. Scoped responses only contain
    // cells for active columns, so inactive files still cannot be downloaded.
    const columns = [...board.columns,...Object.values(board.variants ?? {}).flat()];
    const ids = new Set(columns.filter(c => c.type === "files").map(c => c.id));
    for (const row of Object.values(board.cells)) {
      for (const [id, value] of Object.entries(row)) {
        if (ids.has(id)) for (const file of readAttachments(value)) keys.add(file.key);
      }
    }
  }
  for (const item of [...state.tasks, ...state.threads]) {
    for (const file of item.attachments) if (file.downloadable) keys.add(file.id);
    for (const comment of item.comments) {
      for (const file of comment.attachments ?? []) if (file.downloadable) keys.add(file.id);
    }
  }
  return keys;
}

// The ordinary JSON endpoint can unlink existing files. Only the upload
// endpoint may introduce new keys, even if a caller knows a private file ID.
export function validateFileCommand(state: Workspace, command: Command) {
  if (command.type === "postUpdate" && "demoFiles" in command) {
    throw new CastleError("Upload files with your update.", "DEMO_ONLY");
  }
  if (command.type !== "setBoardCell" && command.type !== "createTask" && command.type !== "createProject") return;
  const board = state.boards[command.type === "setBoardCell" ? command.board : command.type === "createTask" ? "tasks" : "projects"];
  const cells = command.type === "setBoardCell" ? { [command.columnId]: command.value } : command.cells;
  if (!cells) return;
  for (const column of board.columns) {
    if (column.type !== "files" || !cells[column.id]) continue;
    const existing = command.type === "setBoardCell" ? board.cells[command.rowId]?.[column.id] : "";
    const allowed = new Map(readAttachments(existing ?? "").map(file => [file.key, file.name]));
    const files = readAttachments(cells[column.id]);
    if (!files.length || files.some(file => allowed.get(file.key) !== file.name || !allowed.delete(file.key))) {
      throw new CastleError("Upload files using the Files column.", "INVALID_FILE_REFERENCE", 403);
    }
  }
}

export async function removeUnlinkedFiles(db: PoolClient, previous: Workspace, next: Workspace) {
  // Compare full states to retain files referenced by copies or archived rows.
  const kept = links(next);
  const removed = [...links(previous)].filter(key => !kept.has(key));
  if (removed.length) await db.query("DELETE FROM board_files WHERE id = ANY($1::uuid[])", [removed]);
}

function readUpdate(data: FormData): Update {
  const raw = data.get("command");
  if (typeof raw !== "string" || data.getAll("command").length !== 1 ||
      [...data.keys()].some(key => key !== "command" && key !== "files")) {
    throw new CastleError("Send one update and its files.", "INVALID_UPLOAD");
  }
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { throw new CastleError("The update contains invalid JSON.", "INVALID_JSON"); }
  const command = commandSchema.parse(value);
  if (command.type !== "postUpdate") throw new CastleError("Choose an update to attach files to.", "INVALID_UPLOAD");
  return command;
}

function attachToUpdate(state: Workspace, viewer: string, command: Update, uploads: Upload[]) {
  validateFileCommand(state, command);
  const next = applyWorkspaceCommand(state, viewer, command);
  const post = command.board === "tasks"
    ? next.tasks.find(task => task.id === command.rowId)?.comments.at(-1)
    : command.parentId
      ? next.threads.find(thread => thread.id === command.parentId)?.comments.at(-1)
      : next.threads[0];
  if (!post || post.authorId !== viewer) throw new CastleError("The update could not be saved.", "INVALID_UPDATE", 409);
  post.attachments = uploads.map(({ key, name, file }) => ({
    id: key, name, size: file.size.toLocaleString("en-US") + (file.size === 1 ? " byte" : " bytes"),
    createdAt: post.createdAt, downloadable: true,
  }));
  return next;
}

function attachToCell(state: Workspace, viewer: string, data: FormData, uploads: Upload[]) {
  const board = z.enum(["tasks", "projects"]).parse(data.get("board"));
  const id = z.string().trim().min(1).max(120);
  const rowId = id.parse(data.get("rowId"));
  const columnId = id.parse(data.get("columnId"));
  const target = state.boards[board];
  if (!target.columns.some(column => column.id === columnId && column.type === "files" && !column.builtin)) {
    throw new CastleError("Choose a Files column.", "INVALID_COLUMN");
  }
  const existing = readAttachments(target.cells[rowId]?.[columnId] ?? "");
  const value = JSON.stringify([...existing, ...uploads.map(({ key, name }) => ({ key, name }))]);
  return applyWorkspaceCommand(state, viewer, { type: "setBoardCell", board, rowId, columnId, value });
}

export async function uploadFiles(request: NextRequest, cookie: string, target: "board" | "update") {
  requireMutation(request, "multipart/form-data");
  if (!cookie) throw new CastleError("Sign in to upload files.", "SIGN_IN_REQUIRED", 401);
  const body = await boundedBody(request, uploadLimit + 65536);
  const data = await new Response(body, {
    headers: { "Content-Type": request.headers.get("content-type")! },
  }).formData().catch(() => { throw new CastleError("Invalid upload.", "INVALID_UPLOAD"); });
  const update = target === "update" ? readUpdate(data) : undefined;
  const files = z.array(z.file()).min(1).max(20).parse(data.getAll("files"));
  if (files.reduce((sum, file) => sum + file.size, 0) > uploadLimit) {
    throw new CastleError("Choose up to 10 MiB per upload.", "TOO_LARGE", 413);
  }
  const filename = z.string().trim().min(1).max(255).regex(/^[^/\\\p{Cc}]+$/u, "Choose a valid file name.");
  const uploads = files.map(file => ({ key: randomUUID(), name: filename.parse(file.name), file }));
  return transaction(async db => {
    await lockWorkspace(db);
    const viewer = await sessionViewer(db, cookie);
    const state = await loadWorkspace(db);
    const next = update
      ? attachToUpdate(state, viewer, update, uploads)
      : attachToCell(state, viewer, data, uploads);
    for (const { key, name, file } of uploads) {
      await db.query("INSERT INTO board_files(id, filename, contents, uploaded_by) VALUES ($1, $2, $3, $4)",
        [key, name, Buffer.from(await file.arrayBuffer()), viewer]);
    }
    return scopedWorkspace(await saveWorkspace(db, state, next), viewer);
  });
}

export async function downloadFile(request: NextRequest, cookie: string) {
  const key = z.uuid().parse(request.nextUrl.searchParams.get("key"));
  return transaction(async db => {
    const viewer = await sessionViewer(db, cookie);
    const visible = scopedWorkspace(await loadWorkspace(db), viewer);
    const missing = new CastleError("This file is unavailable.", "NOT_FOUND", 404);
    if (!links(visible).has(key)) throw missing;
    const result = await db.query("SELECT filename, contents FROM board_files WHERE id = $1", [key]);
    const file = result.rows[0];
    if (!file) throw missing;
    const name = encodeURIComponent(file.filename).replaceAll("'", "%27");
    return new Response(file.contents, { headers: {
      ...headers, "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''" + name,
      "Content-Security-Policy": "sandbox", "Cross-Origin-Resource-Policy": "same-origin",
    } });
  });
}
