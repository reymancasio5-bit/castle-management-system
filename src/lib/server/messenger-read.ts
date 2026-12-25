import "server-only";
import type { PoolClient } from "pg";
import { CastleError } from "../domain";
import { pageSize, type ChatCommand, type ChatMessage, type ChatPage, type ChatSync } from "../messenger";
import { incomingCall } from "./calls";
import { messagingEmployeeSql } from "./auth";

export const missingChat = () => new CastleError("This conversation is unavailable.", "NOT_FOUND", 404);

// A preview always reflects the current message, including a deleted or edited reply target.
const preview = (alias: "m" | "parent") => `CASE
  WHEN ${alias}.deleted_at IS NOT NULL THEN 'Message deleted'
  WHEN ${alias}.body <> '' THEN left(${alias}.body, 240)
  ELSE (SELECT name FROM chat_files WHERE message_id = ${alias}.id ORDER BY position LIMIT 1)
END`;

// Call after authorizing membership. The extra row determines whether another page exists.
export async function messagePage(db: PoolClient, viewer: string, id: string,
  { before, search, only, archived = false }: { before?: string; search?: string; only?: string; archived?: boolean } = {}): Promise<ChatPage> {
  const { rows } = await db.query<ChatMessage>(`
    SELECT m.id::text, m.conversation_id AS "conversationId", COALESCE(m.sender_id, 'deleted') AS "senderId",
      m.body, m.created_at AS "createdAt", m.edited_at AS "editedAt", m.deleted_at IS NOT NULL AS deleted,
      CASE WHEN parent.id IS NOT NULL THEN json_build_object(
        'id', parent.id::text, 'senderId', COALESCE(parent.sender_id, 'deleted'), 'body', ${preview("parent")},
        'deleted', parent.deleted_at IS NOT NULL) END AS reply,
      COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.name, 'size', octet_length(f.contents),
        'mime', COALESCE(f.image_type, 'application/octet-stream')) ORDER BY f.position)
        FROM chat_files f WHERE f.message_id = m.id), '[]') AS files,
      COALESCE((SELECT json_agg(r ORDER BY r.emoji) FROM (
        SELECT emoji, array_agg(employee_id ORDER BY employee_id) AS "memberIds"
        FROM chat_reactions WHERE message_id = m.id GROUP BY emoji
      ) r), '[]') AS reactions
    FROM chat_visible_messages m
    LEFT JOIN chat_visible_messages parent ON parent.conversation_id = m.conversation_id AND parent.id = m.reply_to
      AND parent.viewer_id = m.viewer_id AND ($3 OR NOT parent.archived)
    WHERE m.viewer_id = $1 AND m.conversation_id = $2 AND m.archived = $3
      AND ($4::bigint IS NULL OR m.id < $4) AND ($5::bigint IS NULL OR m.id = $5)
      AND ($6::text IS NULL OR (m.deleted_at IS NULL AND (strpos(lower(m.body), lower($6)) > 0 OR EXISTS (
        SELECT 1 FROM chat_files f WHERE f.message_id = m.id AND strpos(lower(f.name), lower($6)) > 0
      ))))
    ORDER BY m.id DESC LIMIT $7`, [viewer, id, archived, before, only, search, pageSize + 1]);
  return { hasMore: rows.length > pageSize, messages: rows.slice(0, pageSize).reverse() };
}

type Overview = Pick<ChatSync, "contacts" | "conversations" | "meetings">;
type Sync = Extract<ChatCommand, { type: "sync" }>;

export async function syncChats(db: PoolClient, viewerId: string, command: Sync): Promise<ChatSync> {
  const id = command.conversationId?.toLowerCase();
  if (command.readThrough) {
    if (!id) throw new CastleError("Choose a conversation to mark as read.", "INVALID_COMMAND");
    // Only advance to a real message in this conversation. A stale tab cannot undo a receipt.
    await db.query(`
      UPDATE chat_members c SET read_through = m.id FROM chat_visible_messages m
      WHERE c.employee_id = $1 AND c.conversation_id = $2 AND m.conversation_id = c.conversation_id
        AND m.viewer_id = c.employee_id AND NOT m.archived
        AND m.id = $3 AND c.read_through < m.id`, [viewerId, id, command.readThrough]);
  }

  // The regular poll needs no message history or attachment bytes. Use a single
  // statement for presence, registered contacts, participant state and unread counts.
  const { rows: [overview] } = await db.query<Overview>(`
    WITH expired_rooms AS (
      -- No permanent chat backs a standalone room. Sweep abandoned rooms
      -- after the last live participant expires, even if nobody calls again.
      DELETE FROM chat_meetings m WHERE m.conversation_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM chat_meeting_participants p
          WHERE p.meeting_id = m.id AND p.seen_at > now() - interval '90 seconds')
    ), heartbeat AS (
      INSERT INTO chat_presence(employee_id)
      SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM chat_presence
        WHERE employee_id = $1 AND seen_at > now() - interval '12 seconds')
      ON CONFLICT (employee_id) DO UPDATE SET seen_at = GREATEST(chat_presence.seen_at, excluded.seen_at)
    ), contacts AS (
      SELECT e.id, e.data->>'name' AS name, e.data->>'initials' AS initials,
        e.data->>'color' AS color, e.data->>'team' AS team,
        CASE WHEN e.id = $1 THEN now() ELSE p.seen_at END AS "lastActive"
      FROM accounts a JOIN employees e ON e.id = a.employee_id
      LEFT JOIN chat_presence p ON p.employee_id = e.id
      WHERE ${messagingEmployeeSql}
    ), chats AS (
      SELECT c.id, c.name, me.pinned, me.muted, me.archived, me.hidden,
        c.id::text || ':' || c.version::text || ':' || me.personal_version::text AS version,
        (SELECT max(m.id)::text FROM chat_messages m WHERE m.conversation_id = c.id) AS "lastMessageId",
        (SELECT count(*) FROM chat_message_preferences p WHERE p.conversation_id = c.id
          AND p.employee_id = $1 AND p.state = 'archived') AS "archivedCount",
        roster."memberIds", roster."readThrough", roster.typing, last_message.latest, live.info AS meeting,
        CASE WHEN c.kind = 'direct' AND cardinality(roster."memberIds") = 1
          THEN COALESCE(roster.unavailable_name, 'Deleted user') END AS "unavailableName",
        (SELECT count(*) FROM chat_visible_messages m WHERE m.conversation_id = c.id AND m.id > me.read_through
          AND m.viewer_id = $1 AND NOT m.archived
          AND m.sender_id IS DISTINCT FROM $1 AND m.deleted_at IS NULL) AS unread
      FROM chat_members me JOIN chat_conversations c ON c.id = me.conversation_id
      LEFT JOIN chat_meeting_status live ON live.conversation_id = c.id AND live.state IN ('ringing', 'active')
      CROSS JOIN LATERAL (
        SELECT array_agg(e.id ORDER BY e.id) FILTER (WHERE ${messagingEmployeeSql}) AS "memberIds",
          json_object_agg(e.id, m.read_through::text) FILTER (WHERE ${messagingEmployeeSql}) AS "readThrough",
          COALESCE(array_agg(e.id) FILTER (WHERE ${messagingEmployeeSql} AND m.typing_until > now() AND e.id <> $1), '{}') AS typing,
          max(e.data->>'name') FILTER (WHERE NOT (${messagingEmployeeSql})) AS unavailable_name
        FROM chat_members m JOIN employees e ON e.id = m.employee_id WHERE m.conversation_id = c.id
      ) roster
      LEFT JOIN LATERAL (
        SELECT m.created_at, json_build_object('id', m.id::text, 'senderId', COALESCE(m.sender_id, 'deleted'),
          'body', ${preview("m")}, 'createdAt', m.created_at) AS latest
        FROM chat_visible_messages m WHERE m.conversation_id = c.id AND m.viewer_id = $1 AND NOT m.archived
        ORDER BY m.id DESC LIMIT 1
      ) last_message ON true
      WHERE me.employee_id = $1
      ORDER BY me.pinned DESC, COALESCE(last_message.created_at, c.created_at) DESC, c.id
    )
    SELECT (SELECT json_agg(contacts ORDER BY name, id) FROM contacts) AS contacts,
      COALESCE((SELECT json_agg(s.info ORDER BY s.ring_until DESC)
        FROM chat_meeting_invitees i JOIN chat_meeting_status s ON s.id = i.meeting_id
        WHERE i.employee_id = $1 AND s.state IN ('ringing', 'active')), '[]') AS meetings,
      COALESCE((SELECT json_agg(chats) FROM chats), '[]') AS conversations`, [viewerId]);
  const result: ChatSync = { ...overview, viewerId, incoming: await incomingCall(db, viewerId) };
  if (id) {
    const chat = overview.conversations.find(item => item.id === id);
    if (!chat) throw missingChat();
    if (command.version !== chat.version) result.page = await messagePage(db, viewerId, id);
  }
  return result;
}
