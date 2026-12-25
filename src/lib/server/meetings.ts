import "server-only";
import type { PoolClient } from "pg";
import type { CallInfo, CallRequest, MeetingSync } from "../calls";
import { CastleError } from "../domain";
import { messagingEmployeeSql } from "./auth";

type Enter = Extract<CallRequest, { type: "startRoom" | "startMeeting" | "joinMeeting" }>;
type Command = Extract<CallRequest, { type: "syncMeeting" | "leaveMeeting" | "declineMeeting" }>;
type Poll = Extract<Command, { type: "syncMeeting" }>;
const unavailable = () => new CastleError("This meeting is unavailable.", "CALL_EXPIRED", 404);

// Call after locking the accounts being reserved. Receiving a meeting
// invitation alone doesn't reserve a member's devices.
export async function checkAvailable(db: PoolClient, ids: string[]) {
  const busy = await db.query(`
    SELECT 1 FROM chat_calls WHERE (caller_id = ANY($1) OR callee_id = ANY($1))
      AND state IN ('ringing', 'active') AND expires_at > now()
    UNION ALL
    SELECT 1 FROM chat_meeting_participants p JOIN chat_meeting_status s ON s.id = p.meeting_id
      WHERE p.employee_id = ANY($1) AND p.seen_at > now() - interval '90 seconds'
      AND s.state IN ('ringing', 'active') LIMIT 1`, [ids]);
  if (busy.rowCount) throw new CastleError(ids.length === 1 ? "You are already in a call." :
    "One of you is already in a call. Try again shortly.", "BUSY", 409);
}

// Serialize roster changes before reading the current state. A simultaneous
// departure and join must agree on whether there is still a meeting to join.
async function lockMeeting(db: PoolClient, viewer: string, id: string) {
  const result = await db.query(`SELECT m.id FROM chat_meetings m
    JOIN chat_meeting_roster me ON me.meeting_id = m.id
    WHERE m.id = $1 AND me.employee_id = $2 FOR UPDATE OF m`, [id, viewer]);
  if (!result.rowCount) throw unavailable();
}

export async function enterMeeting(db: PoolClient, viewer: string, input: Enter) {
  // Serialize calls by this account while allowing concurrent invitations to
  // reference it. Only the caller is reserved until someone actually joins.
  await db.query("SELECT 1 FROM accounts WHERE employee_id = $1 FOR NO KEY UPDATE", [viewer]);
  let id: string;
  if (input.type !== "joinMeeting") {
    if (input.type === "startRoom") {
      const members = await db.query(`SELECT e.id FROM employees e JOIN accounts a ON a.employee_id = e.id
        WHERE e.id <> $1 AND e.id = ANY($2) AND ${messagingEmployeeSql} FOR SHARE OF e`, [viewer, input.memberIds]);
      // Duplicate, self, unregistered and blocked recipients all fail this count.
      if (members.rowCount !== input.memberIds.length) {
        throw new CastleError("Choose different registered teammates for this meeting.", "INVALID_MEMBERS");
      }
    } else {
      const group = await db.query(`SELECT c.id FROM chat_conversations c
        JOIN chat_members me ON me.conversation_id = c.id AND me.employee_id = $2
        WHERE c.id = $1 AND c.kind = 'group' AND EXISTS (
          SELECT 1 FROM chat_members other JOIN employees e ON e.id = other.employee_id
          WHERE other.conversation_id = c.id AND e.id <> $2 AND ${messagingEmployeeSql}
        ) FOR UPDATE OF c`, [input.conversationId, viewer]);
      if (!group.rowCount) throw unavailable();
    }
    await checkAvailable(db, [viewer]);
    await db.query(`DELETE FROM chat_meetings WHERE id IN (
      SELECT id FROM chat_meeting_status WHERE state IN ('ended', 'declined'))`);
    const { rows: [room] } = await db.query<{ id: string }>(`
      INSERT INTO chat_meetings (conversation_id, caller_id, video, responded, room_name)
      VALUES ($1, $2, $3, ARRAY[$2], $4) ON CONFLICT (conversation_id) DO NOTHING RETURNING id`,
    [input.type === "startMeeting" ? input.conversationId : null, viewer, input.video, input.type === "startRoom" ? input.name : null]);
    if (!room) throw new CastleError("A meeting is already in progress. Join it from the group chat.", "BUSY", 409);
    id = room.id;
    if (input.type === "startRoom") {
      await db.query(`INSERT INTO chat_meeting_invitees(meeting_id, employee_id)
        SELECT $1, unnest($2::text[])`, [id, [viewer, ...input.memberIds]]);
    }
  } else {
    id = input.id;
    await lockMeeting(db, viewer, id);
    const live = await db.query("SELECT 1 FROM chat_meeting_status WHERE id = $1 AND state IN ('ringing', 'active')", [id]);
    if (!live.rowCount) throw unavailable();
    await checkAvailable(db, [viewer]);
    await db.query(`DELETE FROM chat_meeting_participants
      WHERE meeting_id = $1 AND seen_at <= now() - interval '90 seconds'`, [id]);
    await db.query(`UPDATE chat_meetings SET phase = 'active',
      responded = CASE WHEN $2 = ANY(responded) THEN responded ELSE array_append(responded, $2) END
      WHERE id = $1`, [id, viewer]);
  }
  const { rows: [participant] } = await db.query<{ id: string }>(`
    INSERT INTO chat_meeting_participants(meeting_id, conversation_id, employee_id, tab, camera)
      SELECT id, conversation_id, $2, $3, video FROM chat_meetings WHERE id = $1
    RETURNING id`, [id, viewer, input.tab]);
  const { rows: [room] } = await db.query<{ info: CallInfo }>("SELECT info FROM chat_meeting_status WHERE id = $1", [id]);
  return { call: room.info, participantId: participant.id };
}

// One exchange per browser poll, independent of roster size. Both directions
// are restricted to live peers in this meeting. Stale recipient IDs from a
// previous poll are ignored, and retries cannot replace an existing SDP.
async function exchange(db: PoolClient, self: string, input: Poll, video: boolean) {
  type Peer = MeetingSync["peers"][number];
  const { rows } = await db.query<Omit<Peer, "description"> & { description: string | null; received: number }>(`
    WITH heartbeat AS (
      UPDATE chat_meeting_participants SET camera = $3, sharing = $4, seen_at = now()
      WHERE id = $2 AND (camera <> $3 OR sharing <> $4 OR seen_at < now() - interval '12 seconds')
    ), peers AS (
      SELECT p.id, p.camera, p.sharing, json_build_object('id', e.id, 'name', e.data->>'name',
        'initials', e.data->>'initials', 'color', e.data->>'color') AS peer
      FROM chat_meeting_participants p JOIN employees e ON e.id = p.employee_id
      WHERE p.meeting_id = $1 AND p.id <> $2 AND p.seen_at > now() - interval '90 seconds' AND ${messagingEmployeeSql}
        AND EXISTS (SELECT 1 FROM chat_meeting_participants me WHERE me.id = $2 AND me.meeting_id = $1)
    ), sent AS (
      SELECT * FROM jsonb_to_recordset($5::jsonb) AS x("participantId" uuid, received integer,
        "needDescription" boolean, description text, candidates jsonb)
    ), saved AS (
      INSERT INTO chat_meeting_signals AS s (sender, recipient, description, candidates)
        SELECT $2, p.id, sent.description, COALESCE(sent.candidates, '[]')
        FROM peers p JOIN sent ON sent."participantId" = p.id
        WHERE sent.description IS NOT NULL OR sent.candidates IS NOT NULL
      ON CONFLICT (sender, recipient) DO UPDATE SET
        description = COALESCE(s.description, excluded.description),
        candidates = CASE WHEN jsonb_array_length(excluded.candidates) > jsonb_array_length(s.candidates)
                          THEN excluded.candidates ELSE s.candidates END
    )
    SELECT p.id AS "participantId", p.peer, p.camera, p.sharing, COALESCE(sent.received, 0) AS received,
      CASE WHEN COALESCE(sent."needDescription", true) THEN incoming.description END AS description,
      CASE WHEN jsonb_array_length(incoming.candidates) > COALESCE(sent.received, 0)
           THEN incoming.candidates ELSE '[]' END AS candidates
    FROM peers p LEFT JOIN sent ON sent."participantId" = p.id
    LEFT JOIN chat_meeting_signals incoming ON incoming.sender = p.id AND incoming.recipient = $2
    ORDER BY p.id`, [input.id, self, video && input.camera, input.sharing, JSON.stringify(input.peers)]);
  return rows.map(({ received, description, candidates, ...peer }) => ({
    ...peer, description: description ?? undefined, candidates: candidates.slice(received),
  }));
}

export async function meetingCommand(db: PoolClient, viewer: string, input: Command): Promise<MeetingSync | { ok: true }> {
  if (input.type !== "syncMeeting") await lockMeeting(db, viewer, input.id);
  const { rows: [room] } = await db.query<{
    state: MeetingSync["state"]; video: boolean; invited: boolean; participant: string | null; tab: string | null;
  }>(`SELECT s.state, m.video, s.ring_until > now() AND NOT ($2 = ANY(s.responded)) AS invited,
      p.id AS participant, p.tab
    FROM chat_meetings m JOIN chat_meeting_status s ON s.id = m.id
      JOIN chat_meeting_roster me ON me.meeting_id = m.id AND me.employee_id = $2
      LEFT JOIN chat_meeting_participants p ON p.meeting_id = m.id AND p.employee_id = $2
        AND p.seen_at > now() - interval '90 seconds'
    WHERE m.id = $1 FOR SHARE OF m`, [input.id, viewer]);
  if (!room) throw unavailable();
  if (input.type === "declineMeeting") {
    if (!room.invited || room.state === "ended" || room.state === "declined") {
      throw new CastleError("This meeting is no longer ringing.", "ANSWERED", 409);
    }
    await db.query(`UPDATE chat_meetings m SET responded = array_append(responded, $2),
      phase = CASE WHEN phase = 'ringing' AND NOT EXISTS (
        SELECT 1 FROM chat_meeting_roster other JOIN employees e ON e.id = other.employee_id
        WHERE other.meeting_id = m.id AND e.id <> $2 AND NOT (e.id = ANY(m.responded))
          AND ${messagingEmployeeSql}
      ) THEN 'declined' ELSE phase END WHERE id = $1`, [input.id, viewer]);
    return { ok: true };
  }
  if (!room.participant || room.tab !== input.tab) {
    throw new CastleError("This tab is not in the meeting.", "WRONG_TAB", 409);
  }
  if (input.type === "leaveMeeting") {
    await db.query("DELETE FROM chat_meeting_participants WHERE id = $1", [room.participant]);
    return { ok: true };
  }
  if (room.state === "ended" || room.state === "declined") {
    // The last participant sees the terminal state once. Their browser will
    // stop polling, so release its standalone room and signaling slot here.
    await db.query("DELETE FROM chat_meeting_participants WHERE id = $1 AND conversation_id IS NULL", [room.participant]);
    return { state: room.state, peers: [] };
  }
  return { state: room.state, peers: await exchange(db, room.participant, input, room.video) };
}
