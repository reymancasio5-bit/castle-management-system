import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { CastleError } from "../domain";
import { headers, mutationBody } from "../gateway";
import { chatCommand, type ChatCommand } from "../messenger";
import { messagingEmployeeSql, sessionViewer } from "./auth";
import { transaction } from "./database";
import { messengerSession, parseMessageUpload, storeMessageFiles } from "./messenger-files";
import { messagePage, missingChat, syncChats } from "./messenger-read";
import { databaseFailure } from "./routes";

type Start = Extract<ChatCommand, { type: "start" }>;
type Send = Extract<ChatCommand, { type: "send" }>;
type Change = Extract<ChatCommand, { type: "edit" | "delete" | "react" }>;
type PersonalChange = Extract<ChatCommand, { type: "archiveMessage" | "deleteForMe" }>;
const missingMessage = () => new CastleError("This message is unavailable.", "NOT_FOUND", 404);

async function startChat(db: PoolClient, viewer: string, command: Start) {
  const members = [viewer, ...command.memberIds].sort();
  if (new Set(members).size !== members.length || (!command.name && members.length !== 2)) {
    throw new CastleError("Select other team members and name your group.", "INVALID_MEMBERS");
  }
  const registered = await db.query(`SELECT e.id FROM accounts a JOIN employees e ON e.id = a.employee_id
    WHERE e.id = ANY($1::text[]) AND ${messagingEmployeeSql} ORDER BY e.seq FOR SHARE OF e`, [members]);
  if (registered.rowCount !== members.length) {
    throw new CastleError("Choose active, registered team members.", "INVALID_MEMBERS");
  }
  // Simultaneous starts from either end return the same direct conversation.
  const { rows: [chat] } = await db.query<{id: string}>(`
    INSERT INTO chat_conversations(kind, name, direct_key) VALUES ($1, $2, $3)
    ON CONFLICT (direct_key) DO UPDATE SET direct_key = excluded.direct_key RETURNING id`,
  [command.name ? "group" : "direct", command.name, command.name ? null : JSON.stringify(members)]);
  await db.query(`INSERT INTO chat_members(conversation_id, employee_id)
    SELECT $1, unnest($2::text[])
    ON CONFLICT (conversation_id, employee_id) DO UPDATE
      SET hidden = false, personal_version = chat_members.personal_version + 1
      WHERE chat_members.employee_id = $3 AND chat_members.hidden`, [chat.id, members, viewer]);
  return { conversationId: chat.id };
}

async function sendMessage(db: PoolClient, viewer: string, command: Send, files: File[]) {
  if (!command.body && !files.length) throw new CastleError("Enter a message or attach a file.", "EMPTY_MESSAGE");
  const { conversationId: id, nonce, body, replyTo } = command;
  const { rows: [row] } = await db.query<{ id: string }>(`
    INSERT INTO chat_messages(conversation_id, sender_id, nonce, body, reply_to)
    SELECT $1::uuid, $2, $3::uuid, $4, $5::bigint
    WHERE $5::bigint IS NULL OR EXISTS (
      SELECT 1 FROM chat_visible_messages WHERE conversation_id = $1 AND viewer_id = $2 AND id = $5
        AND NOT archived AND deleted_at IS NULL
    ) ON CONFLICT (conversation_id, sender_id, nonce) DO NOTHING RETURNING id`, [id, viewer, nonce, body, replyTo]);
  // A lost response can be retried without creating duplicate messages or files.
  if (!row) {
    const { rows: [prior] } = await db.query(`
      SELECT id FROM chat_messages WHERE conversation_id = $1 AND sender_id = $2 AND nonce = $3`, [id, viewer, nonce]);
    if (!prior) throw missingMessage();
    const [message] = (await messagePage(db, viewer, id, { only: prior.id })).messages;
    if (!message) throw missingMessage();
    return { message };
  }
  await storeMessageFiles(db, row.id, files);
  await db.query(`WITH shown AS (
      UPDATE chat_members SET hidden = false, typing_until = CASE WHEN employee_id <> $2 THEN typing_until END
      WHERE conversation_id = $1 AND (employee_id = $2 OR hidden)
    ) UPDATE chat_conversations SET version = version + 1 WHERE id = $1`, [id, viewer]);
  return { message: (await messagePage(db, viewer, id, { only: row.id })).messages[0] };
}

async function personalMessage(db: PoolClient, viewer: string, command: PersonalChange) {
  const keys = [command.conversationId, viewer, command.messageId];
  const target = await db.query(`SELECT archived FROM chat_visible_messages
    WHERE conversation_id = $1 AND viewer_id = $2 AND id = $3 AND ($4 OR deleted_at IS NULL)`,
  [...keys, command.type === "deleteForMe"]);
  if (!target.rowCount) throw missingMessage();
  if (command.type === "archiveMessage" && target.rows[0].archived === command.archived) return { ok: true };
  if (command.type === "archiveMessage" && !command.archived) {
    await db.query(`DELETE FROM chat_message_preferences
      WHERE conversation_id = $1 AND employee_id = $2 AND message_id = $3 AND state = 'archived'`, keys);
  } else {
    await db.query(`INSERT INTO chat_message_preferences(conversation_id, employee_id, message_id, state)
      VALUES ($1, $2, $3, $4) ON CONFLICT (conversation_id, employee_id, message_id)
      DO UPDATE SET state = excluded.state`, [...keys, command.type === "deleteForMe" ? "deleted" : "archived"]);
  }
  await db.query(`UPDATE chat_members SET personal_version = personal_version + 1
    WHERE conversation_id = $1 AND employee_id = $2`, [command.conversationId, viewer]);
  return { ok: true };
}

async function deleteChat(db: PoolClient, viewer: string, id: string, through: string | null) {
  // Keep messages sent since the confirmation prompt opened, even if another
  // browser has already cleared part of the same history.
  const result = await db.query(`
    UPDATE chat_members me SET cleared_through = GREATEST(me.cleared_through, $3::bigint),
      hidden = NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.conversation_id = me.conversation_id
        AND m.id > GREATEST(me.cleared_through, $3::bigint)),
      archived = false, pinned = false, typing_until = NULL, personal_version = personal_version + 1
    WHERE me.conversation_id = $1 AND me.employee_id = $2 AND ($3::bigint IS NULL OR EXISTS (
      SELECT 1 FROM chat_messages m WHERE m.conversation_id = me.conversation_id AND m.id = $3))
    RETURNING cleared_through`, [id, viewer, through]);
  if (!result.rowCount) throw missingMessage();
  await db.query(`DELETE FROM chat_message_preferences
    WHERE conversation_id = $1 AND employee_id = $2 AND message_id <= $3`, [id, viewer, result.rows[0].cleared_through]);
  return { ok: true };
}

async function changeMessage(db: PoolClient, viewer: string, command: Change) {
  const { conversationId, messageId } = command;
  const { rows: [target] } = await db.query(`
    SELECT sender_id FROM chat_visible_messages WHERE conversation_id = $1 AND id = $2
      AND viewer_id = $3 AND deleted_at IS NULL`, [conversationId, messageId, viewer]);
  if (!target) throw missingMessage();
  if (command.type !== "react" && target.sender_id !== viewer) {
    throw new CastleError("Only the sender can change this message.", "FORBIDDEN", 403);
  }
  if (command.type === "edit") {
    await db.query("UPDATE chat_messages SET body = $2, edited_at = clock_timestamp() WHERE id = $1",
      [messageId, command.body]);
  } else if (command.type === "delete") {
    // Keep the cursor and reply target, but permanently remove its private contents.
    await db.query(`WITH files AS (DELETE FROM chat_files WHERE message_id = $1),
        reactions AS (DELETE FROM chat_reactions WHERE message_id = $1),
        archives AS (DELETE FROM chat_message_preferences WHERE message_id = $1 AND state = 'archived')
      UPDATE chat_messages SET body = '', edited_at = NULL, reply_to = NULL, deleted_at = clock_timestamp()
      WHERE id = $1`, [messageId]);
  } else {
    await db.query(`WITH removed AS (
        DELETE FROM chat_reactions WHERE message_id = $1 AND employee_id = $2 AND emoji = $3 RETURNING 1
      ) INSERT INTO chat_reactions(message_id, employee_id, emoji)
        SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM removed)
        ON CONFLICT (message_id, employee_id) DO UPDATE SET emoji = excluded.emoji`,
    [messageId, viewer, command.emoji]);
  }
  await db.query("UPDATE chat_conversations SET version = version + 1 WHERE id = $1", [conversationId]);
  return { ok: true };
}

async function dispatch(db: PoolClient, viewer: string, command: ChatCommand, files: File[]) {
  if (command.type === "sync") return syncChats(db, viewer, command);
  if (command.type === "start") return startChat(db, viewer, command);
  const id = command.conversationId;
  if (command.type === "preferences") {
    const saved = await db.query(`UPDATE chat_members SET pinned = COALESCE($3, pinned), muted = COALESCE($4, muted),
        archived = COALESCE($5, archived)
      WHERE conversation_id = $1 AND employee_id = $2 AND NOT hidden`,
    [id, viewer, command.pinned, command.muted, command.archived]);
    if (!saved.rowCount) throw missingChat();
    return { ok: true };
  }
  // Serialize message writes per chat before allocating a cursor. No later message
  // can become visible first and move a read receipt past an uncommitted send.
  const lock = command.type !== "history" && command.type !== "typing";
  const { rows: [chat] } = await db.query(`SELECT c.kind FROM chat_conversations c JOIN chat_members m ON m.conversation_id = c.id
    WHERE c.id = $1 AND m.employee_id = $2` + (lock ? " FOR UPDATE OF c" : ""), [id, viewer]);
  if (!chat) throw missingChat();
  if (command.type === "history") return messagePage(db, viewer, id, command);
  if (command.type === "deleteChat") return deleteChat(db, viewer, id, command.through);
  if (command.type === "archiveMessage" || command.type === "deleteForMe") {
    return personalMessage(db, viewer, command);
  }
  if (chat.kind === "direct") {
    const peer = await db.query(`SELECT e.id FROM chat_members m JOIN employees e ON e.id = m.employee_id
      WHERE m.conversation_id = $1 AND m.employee_id <> $2 AND ${messagingEmployeeSql} FOR SHARE OF e`, [id, viewer]);
    if (peer.rowCount !== 1) throw new CastleError("This member is unavailable. The conversation is read-only.", "MEMBER_UNAVAILABLE", 403);
  }
  if (command.type === "typing") {
    await db.query(`UPDATE chat_members SET typing_until = now() + interval '5 seconds'
      WHERE conversation_id = $1 AND employee_id = $2`, [id, viewer]);
    return { ok: true };
  }
  if (command.type === "send") return sendMessage(db, viewer, command, files);
  return changeMessage(db, viewer, command);
}

export async function messenger(request: NextRequest) {
  try {
    const cookie = messengerSession(request);
    const { input, files } = request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")
      ? await parseMessageUpload(request, cookie)
      : { input: await mutationBody(request), files: [] };
    const command = chatCommand.parse(input);
    if (files.length && command.type !== "send") {
      throw new CastleError("Attach files when sending a message.", "INVALID_UPLOAD");
    }
    const result = await transaction(async db => dispatch(db, await sessionViewer(db, cookie, "messages"), command, files));
    return NextResponse.json(result, { headers });
  } catch (error) { return databaseFailure(error); }
}
