import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { CastleError } from "../domain";
import { boundedBody, headers, mutationBody, requireMutation } from "../gateway";
import { recordingBytes, recordingCommand, recordingUpload, type RecordingNotice } from "../meeting-recording";
import { messagingEmployeeSql, sessionViewer } from "./auth";
import { transaction } from "./database";
import { messengerSession } from "./messenger-files";
import { databaseFailure } from "./routes";
import { checkRecordingDelivery, emailRecording, transcribeRecording } from "./recording-delivery";

type Attendee = { id: string; tab: string; email: string; canRecord: boolean };
type Segment = {
  id: string; series: string; callId: string; owner: string; people: Attendee[];
  started: number; stopped?: number; seen: number;
  next: number; busy?: boolean; retry?: { digest: string; emails: string[] };
};

// Share the current recording between the single Castle server's route handlers.
// The membership snapshot stays in memory briefly to deliver the last part after
// someone leaves. Neither the media nor the transcript is retained here.
const runtime = globalThis as typeof globalThis & { castleRecordings?: Map<string, Segment> };
const sessions = runtime.castleRecordings ??= new Map<string, Segment>();
const denied = () => new CastleError("This recording is unavailable for your call tab.", "RECORDING_DENIED", 403);
function stop(item: Segment) {
  item.stopped ??= Date.now();
}
function expire(item: Segment) {
  if (Date.now() - item.seen > 35_000) stop(item);
  if (item.stopped && Date.now() - item.stopped > 15 * 60_000 && !item.busy) sessions.delete(item.id);
}
function active(callId: string) {
  for (const item of sessions.values()) {
    if (item.callId !== callId) continue;
    expire(item);
    if (!item.stopped) return item;
  }
}

function segment(callId: string, owner: string, people: Attendee[], series: string = randomUUID()) {
  const item: Segment = {
    id: randomUUID(), series, callId, owner, people, started: Date.now(), seen: Date.now(), next: 1,
  };
  sessions.set(item.id, item);
  const cleanup = setInterval(() => {
    expire(item);
    if (!sessions.has(item.id)) clearInterval(cleanup);
  }, 30_000);
  cleanup.unref();
  return item;
}

export async function recordingNotice(db: PoolClient, callId: string, viewer: string, tab: string, peers?: string[]):
Promise<RecordingNotice | undefined> {
  let item = active(callId);
  if (!item) return;
  // On a roster change, issue a fresh recipient list. The previous recording
  // still belongs exclusively to the people who were there.
  if (!item.people.some(person => person.id === viewer && person.tab === tab) ||
      (peers && (peers.length !== item.people.length - 1 || peers.some(id => !item!.people.some(p => p.id === id))))) {
    const people = await attendees(db, callId);
    const current = active(callId);
    if (!current) return;
    if (current.id === item.id && (people.length !== item.people.length ||
        people.some((p, i) => p.tab !== current.people[i].tab || p.id !== current.people[i].id))) {
      stop(item);
      const owner = people.find(p => p.id === current.owner && p.canRecord) ?? people.find(p => p.canRecord);
      if (people.length < 2 || !owner) return;
      item = segment(callId, owner.id, people, current.series);
    } else item = current;
  }
  if (!item.people.some(person => person.id === viewer && person.tab === tab)) return;
  if (item.owner === viewer) item.seen = Date.now();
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
    SELECT e.id, e.email, live.tab,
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
    const viewer = command.type === "request" ? await sessionViewer(db, cookie, "messages", "assistant")
      : await sessionViewer(db, cookie, "messages");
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
    return { id: item.id, participants: live.map(p => p.id), owner: true };
  }
  const item = sessions.get(command.id);
  if (!item || item.callId !== callId || !item.people.some(p => p.id === viewer && p.tab === tab)) throw denied();
  if (command.type === "stop") {
    const current = active(callId);
    if (current?.series === item.series && current.people.some(p => p.id === viewer && p.tab === tab)) stop(current);
  }
  if (command.type === "finish") {
    if (item.owner !== viewer || item.busy) throw denied();
    // If the recording tab just left, the remaining participants still need
    // the current segment for their next poll to transfer the recorder.
    if (item.stopped) sessions.delete(item.id);
  }
  return { ok: true };
}

async function validateMedia(file: FormDataEntryValue | null, kind: "audio" | "video") {
  const invalid = new CastleError("Invalid recording attachment.", "RECORDING_FORMAT", 422);
  if (!file || typeof file === "string" || file.size < 32) throw invalid;
  const prefix = Buffer.from(await file.slice(0, 12).arrayBuffer());
  if (file.type === kind + "/webm" && prefix.readUInt32BE() === 0x1a45dfa3) return file;
  if (file.type === kind + "/mp4" && prefix.toString("ascii", 4, 8) === "ftyp") return file;
  throw invalid;
}

async function deliver(request: NextRequest, cookie: string) {
  requireMutation(request, "multipart/form-data");
  const viewer = await transaction(db => sessionViewer(db, cookie, "messages", "assistant"));
  const raw = await boundedBody(request, recordingBytes + 8192);
  const form = await new Response(raw, { headers: { "Content-Type": request.headers.get("content-type")! } })
    .formData().catch(() => { throw new CastleError("Invalid recording upload.", "INVALID_UPLOAD"); });
  const { callId, id, tab, part } = recordingUpload.parse({
    callId: form.get("callId"), id: form.get("id"), tab: form.get("tab"), part: Number(form.get("part")),
  });
  const item = sessions.get(id);
  if (item) expire(item);
  if (!item?.started || !sessions.has(id) || item.callId !== callId || item.owner !== viewer ||
      !item.people.some(p => p.id === viewer && p.tab === tab)) throw denied();
  if (part < item.next) return { ok: true }; // The previous HTTP response may have been lost.
  if (item.busy || part !== item.next || part > 2 + Math.floor(((item.stopped ?? Date.now()) - item.started) / 10_000)) {
    throw new CastleError("Wait for the previous recording part to finish.", "RECORDING_BUSY", 409);
  }
  item.busy = true;
  try {
    const video = await validateMedia(form.get("video"), "video");
    const audio = await validateMedia(form.get("audio"), "audio");
    if (video.size + audio.size > recordingBytes) throw new CastleError("Recording part is too large.", "TOO_LARGE", 413);
    const digest = createHash("sha256").update(new Uint8Array(await video.arrayBuffer()))
      .update(new Uint8Array(await audio.arrayBuffer())).digest("hex");
    if (item.retry && digest !== item.retry.digest) throw denied();
    const transcript = await transcribeRecording(audio);
    const eligible = await transaction(async db => {
      await sessionViewer(db, cookie, "messages", "assistant");
      return (await db.query<{id:string;email:string}>(`SELECT e.id, e.email FROM employees e
        JOIN accounts a ON a.employee_id=e.id WHERE e.id=ANY($1) AND ${messagingEmployeeSql}`,
        [item.people.map(p => p.id)])).rows;
    });
    const recipients = eligible.filter(person => item.people.some(p => p.id === person.id && p.email === person.email)
      && (!item.retry || item.retry.emails.includes(person.email))).map(p => p.email);
    const { failed } = await emailRecording({ recipients, video, transcript, part, startedAt: item.started });
    if (failed.length) {
      item.retry = { digest, emails: failed };
      throw new CastleError("Some emails couldn’t be sent. Retry to send only the missing copies.", "RECORDING_EMAIL", 502);
    }
    item.retry = undefined;
    item.next++;
    return { ok: true };
  } finally { item.busy = false; }
}

export async function recording(request: NextRequest) {
  try {
    const cookie = messengerSession(request);
    const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data");
    return NextResponse.json(await (multipart ? deliver(request, cookie) : control(request, cookie)), { headers });
  } catch (error) { return databaseFailure(error); }
}
