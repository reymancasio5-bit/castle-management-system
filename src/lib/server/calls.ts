import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { callRequest, type CallInfo, type CallRequest, type CallSetup, type CallSync, type MeetingSync } from "../calls";
import { CastleError } from "../domain";
import { headers, mutationBody } from "../gateway";
import { messagingEmployeeSql, sessionViewer } from "./auth";
import { transaction } from "./database";
import { checkAvailable, enterMeeting, meetingCommand } from "./meetings";
import { recordingNotice } from "./recordings";
import { messengerSession } from "./messenger-files";
import { databaseFailure } from "./routes";

const iceUrl = z.string().max(512).regex(/^(stuns?|turns?):[^\s@]+$/i);
const iceConfig = z.array(z.strictObject({
  urls: z.union([iceUrl, z.array(iceUrl).min(1).max(8)]),
  username: z.string().max(512).optional(),
  credential: z.string().max(1024).optional(),
})).max(12);

// CASTLE_ICE_SERVERS is a JSON array of RTCIceServer entries. A coturn REST
// secret lets clients use short-lived TURN credentials without receiving the secret.
function iceServers(): RTCIceServer[] {
  const config = process.env.CASTLE_ICE_SERVERS;
  if (!config) return [{ urls: "stun:stun.l.google.com:19302" }];
  try {
    const servers = iceConfig.parse(JSON.parse(config));
    const secret = process.env.CASTLE_TURN_SECRET;
    return servers.map(server => {
      const urls = typeof server.urls === "string" ? [server.urls] : server.urls;
      if (!urls.some(url => /^turns?:/i.test(url))) return { urls };
      if (secret) {
        const username = (Math.floor(Date.now() / 1000) + 3600) + ":" + randomUUID();
        const credential = createHmac("sha1", secret).update(username).digest("base64");
        return { urls, username, credential };
      }
      if (!server.username || !server.credential) throw new Error();
      return server;
    });
  } catch {
    throw new CastleError("Ask an administrator to check the call server settings.", "ICE_CONFIG", 503);
  }
}

type Member = CallInfo["peer"];
type Call = {
  id: string; video: boolean; caller_id: string; caller_tab: string; callee_tab: string | null;
  ready: boolean; description: string | null; state: CallSync["state"];
  candidates: RTCIceCandidateInit[] | null;
  caller_camera: boolean; callee_camera: boolean; heartbeat: boolean;
  caller_sharing: boolean; callee_sharing: boolean;
  peer: Member;
};

// Direct invitations take priority and need an offer. A meeting negotiates
// each connection after the member joins, so it can ring immediately.
export async function incomingCall(db: PoolClient, viewerId: string): Promise<CallInfo | null> {
  const { rows: [row] } = await db.query<{ info: CallInfo }>(`
    SELECT jsonb_build_object('id', c.id, 'conversationId', c.conversation_id, 'video', c.video,
      'expiresAt', c.expires_at, 'peer', jsonb_build_object('id', e.id, 'name', e.data->>'name',
        'initials', e.data->>'initials', 'color', e.data->>'color')) AS info, c.expires_at, 1 AS priority
    FROM chat_calls c JOIN chat_conversations d ON d.id = c.conversation_id AND d.kind = 'direct'
      JOIN employees e ON e.id = c.caller_id
    WHERE c.callee_id = $1 AND c.state = 'ringing' AND c.offer IS NOT NULL AND c.expires_at > now()
      AND ${messagingEmployeeSql}
    UNION ALL
    SELECT jsonb_set(s.info, '{expiresAt}', to_jsonb(s.ring_until)), s.ring_until, 2
    FROM chat_meeting_status s JOIN chat_meeting_roster me ON me.meeting_id = s.id
    WHERE me.employee_id = $1 AND s.state IN ('ringing', 'active') AND s.ring_until > now()
      AND NOT ($1 = ANY(s.responded))
      AND NOT EXISTS (SELECT 1 FROM chat_calls WHERE $1 IN (caller_id, callee_id)
        AND state IN ('ringing', 'active') AND expires_at > now())
      AND NOT EXISTS (SELECT 1 FROM chat_meeting_participants p JOIN chat_meeting_status other ON other.id = p.meeting_id
        WHERE p.employee_id = $1 AND p.seen_at > now() - interval '90 seconds' AND other.state IN ('ringing', 'active'))
    ORDER BY priority, expires_at LIMIT 1`, [viewerId]);
  return row?.info ?? null;
}

async function start(db: PoolClient, viewerId: string, input: Extract<CallRequest, {type:"start"}>): Promise<CallSetup> {
  // Lock both accounts in a stable order. Crossed invitations and simultaneous
  // starts in separate direct conversations must share the same busy check.
  const { rows } = await db.query<Member>(`
    SELECT e.id, e.data->>'name' AS name, e.data->>'initials' AS initials, e.data->>'color' AS color
    FROM chat_conversations d JOIN chat_members m ON m.conversation_id = d.id
      JOIN accounts a ON a.employee_id = m.employee_id JOIN employees e ON e.id = a.employee_id
    WHERE d.id = $1 AND d.kind = 'direct' AND ${messagingEmployeeSql}
      AND EXISTS (SELECT 1 FROM chat_members WHERE conversation_id = d.id AND employee_id = $2)
    ORDER BY a.employee_id FOR SHARE OF e FOR UPDATE OF a`, [input.conversationId, viewerId]);
  const peer = rows.find(member => member.id !== viewerId);
  if (rows.length !== 2 || !peer) throw new CastleError("Choose a direct conversation to call.", "NOT_FOUND", 404);
  await db.query("DELETE FROM chat_calls WHERE expires_at <= now()");
  await checkAvailable(db, [viewerId, peer.id]);
  const { rows: [call] } = await db.query(`INSERT INTO chat_calls
    (conversation_id, caller_id, callee_id, caller_tab, video, caller_camera, callee_camera)
    VALUES ($1, $2, $3, $4, $5, $5, $5) RETURNING id, conversation_id AS "conversationId",
    video, expires_at AS "expiresAt"`, [input.conversationId, viewerId, peer.id, input.tab, input.video]);
  return { call: { ...call, peer }, iceServers: iceServers() };
}

async function execute(db: PoolClient, viewerId: string, input: CallRequest): Promise<CallSetup | CallSync | MeetingSync | {ok:true}> {
  if (input.type === "startRoom" || input.type === "startMeeting" || input.type === "joinMeeting") {
    return { ...await enterMeeting(db, viewerId, input), iceServers: iceServers() };
  }
  if (input.type === "syncMeeting" || input.type === "leaveMeeting" || input.type === "declineMeeting") {
    return meetingCommand(db, viewerId, input);
  }
  if (input.type === "start") return start(db, viewerId, input);
  // Once connected, avoid transferring the same SDP and ICE data on every poll.
  const needDescription = input.type === "accept" || (input.type === "sync" && input.needDescription);
  const received = input.type === "sync" ? input.received : 96;
  const { rows: [row] } = await db.query<Call>(`SELECT c.id, c.video, c.caller_id, c.caller_tab,
    c.callee_tab, c.state, c.caller_camera, c.callee_camera, c.caller_sharing, c.callee_sharing, c.offer IS NOT NULL AS ready,
    CASE WHEN $3 THEN CASE WHEN c.caller_id = $2 THEN c.answer ELSE c.offer END END AS description,
    CASE WHEN c.caller_id = $2 AND jsonb_array_length(c.callee_ice) > $4 THEN c.callee_ice
      WHEN c.callee_id = $2 AND jsonb_array_length(c.caller_ice) > $4 THEN c.caller_ice END AS candidates,
    (CASE WHEN c.caller_id = $2 THEN c.caller_seen ELSE c.callee_seen END
      < now() - interval '12 seconds') AS heartbeat,
    json_build_object('id', e.id, 'name', e.data->>'name', 'initials', e.data->>'initials',
      'color', e.data->>'color') AS peer
    FROM chat_calls c JOIN chat_conversations d ON d.id = c.conversation_id AND d.kind = 'direct'
      JOIN employees e ON e.id = CASE WHEN c.caller_id = $2 THEN c.callee_id ELSE c.caller_id END
    WHERE c.id = $1 AND $2 IN (c.caller_id, c.callee_id) AND c.expires_at > now()
      AND (c.state = 'ended' OR ${messagingEmployeeSql})
    FOR UPDATE OF c`, [input.id, viewerId, needDescription, received]);
  if (!row) throw new CastleError("This call has expired.", "CALL_EXPIRED", 404);
  const caller = row.caller_id === viewerId;
  const ownerTab = caller ? row.caller_tab : row.callee_tab;
  if (input.type === "accept" || input.type === "decline") {
    if (caller || row.state !== "ringing" || !row.ready) {
      throw new CastleError("This call is no longer ringing.", "ANSWERED", 409);
    }
  } else if (ownerTab !== input.tab) {
    throw new CastleError("Another tab is handling this call.", "WRONG_TAB", 409);
  }
  if (input.type === "accept") {
    const { rows: [call] } = await db.query(`UPDATE chat_calls SET state = 'active', callee_tab = $2,
      callee_seen = now(), expires_at = now() + interval '90 seconds' WHERE id = $1
      RETURNING id, conversation_id AS "conversationId", video, expires_at AS "expiresAt"`, [input.id, input.tab]);
    return { call: { ...call, peer: row.peer }, iceServers: iceServers(), offer: row.description! };
  }
  if (input.type === "end" || input.type === "decline") {
    await db.query(`UPDATE chat_calls SET state = $2, expires_at = now() + interval '30 seconds',
      offer = NULL, answer = NULL, caller_ice = '[]', callee_ice = '[]'
      WHERE id = $1 AND state IN ('active', 'ringing')`, [input.id, input.type === "end" ? "ended" : "declined"]);
    return { ok: true };
  }
  if (row.state === "ended" || row.state === "declined") {
    return { state: row.state, candidates: [], camera: false, sharing: false };
  }
  const own = caller ? "caller" : "callee";
  const other = caller ? "callee" : "caller";
  const sdp = caller ? "offer" : "answer";
  const camera = row.video && input.camera;
  const sharing = input.sharing ?? false;
  // Candidates are cumulative and descriptions immutable. A retry after a
  // dropped response cannot duplicate candidates or overwrite a peer's signal.
  if (input.description || input.candidates || camera !== row[`${own}_camera`] ||
      sharing !== row[`${own}_sharing`] || (row.heartbeat && row.state === "active")) {
    await db.query(`UPDATE chat_calls SET ${sdp} = COALESCE(${sdp}, $2),
      ${own}_ice = COALESCE($3::jsonb, ${own}_ice), ${own}_camera = $4, ${own}_sharing = $5, ${own}_seen = now(),
      expires_at = CASE WHEN state = 'active' THEN ${other}_seen + interval '90 seconds' ELSE expires_at END
      WHERE id = $1`, [row.id, input.description, input.candidates && JSON.stringify(input.candidates), camera, sharing]);
  }
  return {
    state: row.state, camera: row[`${other}_camera`], sharing: row[`${other}_sharing`],
    description: row.description ?? undefined,
    candidates: row.candidates?.slice(input.received) ?? [],
  };
}

export async function calls(request: NextRequest) {
  try {
    const cookie = messengerSession(request);
    const input = callRequest.parse(await mutationBody(request));
    const result = await transaction(async db => {
      const viewerId = await sessionViewer(db, cookie, "messages");
      const result = await execute(db, viewerId, input);
      // Snapshot actual joins and departures even between two recorder polls.
      // Ending the call can also be the final request from either browser.
      if (input.type === "joinMeeting" || input.type === "leaveMeeting" || input.type === "end") {
        await recordingNotice(db, input.id, viewerId, input.tab, []);
      }
      return input.type === "sync" || input.type === "syncMeeting"
        ? { ...result, recording: await recordingNotice(db, input.id, viewerId, input.tab,
          "peers" in result ? result.peers.map(peer => peer.peer.id) :
            "state" in result && result.state !== "active" ? [] : undefined) }
        : result;
    });
    return NextResponse.json(result, { headers });
  } catch (error) { return databaseFailure(error); }
}
