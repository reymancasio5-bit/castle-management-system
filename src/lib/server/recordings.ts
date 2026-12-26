import "server-only";
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { CastleError } from "../domain";
import { boundedBody, headers, mutationBody, requireMutation } from "../gateway";
import { recordingBytes, recordingCommand, recordingUpload, type RecordingNotice } from "../meeting-recording";
import { messagingEmployeeSql, sessionViewer } from "./auth";
import { transaction } from "./database";
import { messengerSession } from "./messenger-files";
import { databaseFailure } from "./routes";
import { RecordingBatch, type RecordingTrack } from "./recording-batch";
import { checkRecordingDelivery, noSpeech, transcribeVoice } from "./recording-delivery";
import { recordingVoices, transcribeVoices } from "./recording-voices";

type Attendee = { id: string; tab: string; email: string; name: string; canRecord: boolean };
type Segment = {
  id: string; series: RecordingBatch; track: RecordingTrack; callId: string; owner: string; people: Attendee[];
  started: number; stopped?: number; seen: number;
  next: number;
};

// Share the current recording between the single Castle server's route handlers.
// Upload authority belongs to a single tab for each segment. All segments
// from the same recording share one ordered set of files and attendees.
const runtime = globalThis as typeof globalThis & { castleRecordings?: Map<string, Segment> };
const sessions = runtime.castleRecordings ??= new Map<string, Segment>();
const denied = () => new CastleError("This recording is unavailable for your call tab.", "RECORDING_DENIED", 403);
function stop(item: Segment) {
  item.stopped ??= Date.now();
  item.series.stop();
}
function active(callId: string) {
  for (const item of sessions.values()) {
    if (item.callId !== callId || item.stopped) continue;
    if (Date.now() - item.seen > 35_000) stop(item);
    if (!item.stopped) return item;
  }
}

function segment(callId: string, owner: string, people: Attendee[], series = new RecordingBatch()) {
  const item: Segment = {
    id: randomUUID(), series, track: series.addTrack(people), callId, owner, people,
    started: Date.now(), seen: Date.now(), next: 1,
  };
  sessions.set(item.id, item);
  return item;
}

function monitor(item: Segment) {
  const { series, callId } = item;
  const cleanup = setInterval(() => {
    active(callId);
    series.progress();
    if (!series.expired()) return;
    for (const [id, session] of sessions) if (session.series === series) sessions.delete(id);
    clearInterval(cleanup);
  }, 5_000);
  cleanup.unref();
}

export async function recordingNotice(db: PoolClient, callId: string, viewer: string, tab: string, peers?: string[]):
Promise<RecordingNotice | undefined> {
  let item = active(callId);
  if (!item) return;
  // A roster change rotates capture without splitting the meeting's delivery.
  if (!item.people.some(person => person.id === viewer && person.tab === tab) ||
      (peers && (peers.length !== item.people.length - 1 || peers.some(id => !item!.people.some(p => p.id === id))))) {
    const people = await attendees(db, callId);
    const current = active(callId);
    if (!current) return;
    if (current.id === item.id && (people.length !== item.people.length ||
        people.some((p, i) => p.tab !== current.people[i].tab || p.id !== current.people[i].id))) {
      const owner = people.find(p => p.id === current.owner && p.canRecord) ?? people.find(p => p.canRecord);
      if (people.length < 2 || !owner) {
        stop(item);
        return;
      }
      item.stopped = Date.now();
      item = segment(callId, owner.id, people, current.series);
    } else item = current;
  }
  if (!item.people.some(person => person.id === viewer && person.tab === tab)) return;
  if (item.owner === viewer) {
    item.seen = Date.now();
    item.track.expected = true;
  }
  return { id: item.id, participants: item.people.map(p => p.id), owner: viewer === item.owner };
}
// Only live call participants qualify. Chat membership, invitation lists and
// client-supplied addresses are never used as a distribution list.
async function attendees(db: PoolClient, callId: string) {
  const { rows } = await db.query<Attendee>(`
    WITH live AS (
      SELECT p.employee_id, p.tab FROM chat_meeting_participants p
      JOIN chat_meeting_status m ON m.id = p.meeting_id
      WHERE m.id = $1 AND m.state = 'active' AND p.seen_at > now() - interval '90 seconds'
      UNION ALL
      SELECT who.employee_id, who.tab FROM chat_calls c
      CROSS JOIN LATERAL (VALUES (c.caller_id, c.caller_tab), (c.callee_id, c.callee_tab)) who(employee_id, tab)
      WHERE c.id = $1 AND c.state = 'active' AND c.expires_at > now()
    )
    SELECT e.id, e.email, e.data->>'name' AS name, live.tab,
      (e.role = 'Administrator' OR COALESCE(e.data->'pageAccess'->>'assistant','true') = 'true') AS "canRecord"
    FROM live
    JOIN employees e ON e.id = live.employee_id JOIN accounts a ON a.employee_id = e.id
    WHERE ${messagingEmployeeSql} ORDER BY e.id`, [callId]);
  return rows;
}

async function control(request: NextRequest, cookie: string) {
  const command = recordingCommand.parse(await mutationBody(request, 2048));
  const { callId, tab } = command;
  const { viewer, people } = await transaction(async db => {
    const viewer = command.type === "stop" ? await sessionViewer(db, cookie, "messages")
      : await sessionViewer(db, cookie, "messages", "assistant");
    return { viewer, people: command.type === "request" ? await attendees(db, callId) : [] };
  });
  if (command.type === "request") {
    if (people.length < 2 || !people.some(p => p.id === viewer && p.tab === tab)) throw denied();
    const conflict = () => new CastleError("This meeting is already being recorded.", "RECORDING_BUSY", 409);
    if (active(callId)) throw conflict();
    await checkRecordingDelivery();
    const live = await transaction(db => attendees(db, callId));
    if (live.length < 2 || !live.some(p => p.id === viewer && p.tab === tab && p.canRecord)) throw denied();
    if (active(callId)) throw conflict();
    const item = segment(callId, viewer, live);
    item.track.expected = true;
    monitor(item);
    return { id: item.id, participants: live.map(p => p.id), owner: true };
  }
  const item = sessions.get(command.id);
  if (!item || item.callId !== callId || !item.people.some(p => p.id === viewer && p.tab === tab)) throw denied();
  if (command.type === "stop") {
    const current = active(callId);
    if (current?.series === item.series && current.people.some(p => p.id === viewer && p.tab === tab)) stop(current);
  }
  if (command.type === "finish" || command.type === "retry") {
    if (item.owner !== viewer || item.track.busy) throw denied();
    if (item.series.accepting) item.track.finished = true;
    const status = item.series.progress(command.type === "retry");
    // A final upload can beat the concurrent stop or hangup request.
    return { status: status === "staged" && !item.stopped ? "pending" : status };
  }
  return { ok: true };
}

async function validateVideo(file: FormDataEntryValue | null) {
  const invalid = new CastleError("Invalid recording attachment.", "RECORDING_FORMAT", 422);
  if (!file || typeof file === "string" || file.size < 32) throw invalid;
  const prefix = Buffer.from(await file.slice(0, 12).arrayBuffer());
  if (file.type === "video/webm" && prefix.readUInt32BE() === 0x1a45dfa3) return file;
  if (file.type === "video/mp4" && prefix.toString("ascii", 4, 8) === "ftyp") return file;
  throw invalid;
}

async function upload(request: NextRequest, cookie: string) {
  requireMutation(request, "multipart/form-data");
  const viewer = await transaction(db => sessionViewer(db, cookie, "messages", "assistant"));
  const raw = await boundedBody(request, recordingBytes + 64 * 1024);
  const form = await new Response(raw, { headers: { "Content-Type": request.headers.get("content-type")! } })
    .formData().catch(() => { throw new CastleError("Invalid recording upload.", "INVALID_UPLOAD"); });
  const { callId, id, tab, part } = recordingUpload.parse({
    callId: form.get("callId"), id: form.get("id"), tab: form.get("tab"), part: Number(form.get("part")),
  });
  const item = sessions.get(id);
  if (!item || item.callId !== callId || item.owner !== viewer ||
      !item.people.some(p => p.id === viewer && p.tab === tab)) throw denied();
  if (part < item.next) return { ok: true }; // The previous HTTP response may have been lost.
  if (!item.series.accepting || item.track.finished) throw denied();
  // Simultaneous mono PCM inputs can fill a part faster in a large room.
  const minPartMs = Math.min(10_000, 200_000 / item.people.length);
  if (item.track.busy || part !== item.next || part > 2 + Math.floor(((item.stopped ?? Date.now()) - item.started) / minPartMs)) {
    throw new CastleError("Wait for the previous recording part to finish.", "RECORDING_BUSY", 409);
  }
  item.track.busy = true;
  try {
    const video = await validateVideo(form.get("video"));
    const voices = await recordingVoices(form, item.owner, item.people);
    const total = voices.reduce((size, clip) => size + clip.audio.size, video.size);
    if (total > recordingBytes) throw new CastleError("Recording part is too large.", "TOO_LARGE", 413);
    const transcript = await transcribeVoices(voices, transcribeVoice, request.signal);
    await transaction(db => sessionViewer(db, cookie, "messages", "assistant"));
    await item.series.save(item.track, video, transcript || noSpeech);
    item.next++;
    return { ok: true };
  } finally { item.series.uploadSettled(item.track); }
}

export async function recording(request: NextRequest) {
  try {
    const cookie = messengerSession(request);
    const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data");
    return NextResponse.json(await (multipart ? upload(request, cookie) : control(request, cookie)), { headers });
  } catch (error) { return databaseFailure(error); }
}
