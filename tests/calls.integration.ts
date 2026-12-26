import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { CallRequest, CallSetup, CallSync, MeetingSync } from "../src/lib/calls";
import type { ChatSync } from "../src/lib/messenger";
import { verifyRecordingDelivery } from "./recording.integration";

// Three signed-in sessions from the disposable Messenger integration suite.
export async function verifyCalls(origin: string, admin: string, member: string, manager: string,
  conversationId: string, group: string) {
  function post(cookie: string, command: unknown, route = "/calls", csrf = true) {
    const headers = new Headers({ cookie, origin, "Content-Type": "application/json" });
    if (csrf) headers.set("X-Castle-Request", "workspace");
    return fetch(origin + "/api/messenger" + route, {
      method: "POST", headers, body: JSON.stringify(command), redirect: "error",
    });
  }
  async function run<T = {ok: true}>(cookie: string, command: CallRequest): Promise<T> {
    const response = await post(cookie, command);
    assert.equal(response.status, 200, "Call " + command.type + " returned " + response.status);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    return response.json();
  }
  async function overview(cookie: string): Promise<ChatSync> {
    const response = await post(cookie, { type: "sync" }, "");
    assert.equal(response.status, 200);
    return response.json();
  }
  const caller = randomUUID(), callee = randomUUID();
  const start = { type: "start", tab: caller, conversationId, video: true } as const;
  const meeting = { type: "startMeeting", tab: caller, conversationId: group, video: false } as const;
  assert.equal((await post("", start)).status, 401);
  assert.equal((await post(member, start, "/calls", false)).status, 403);
  assert.equal((await post(member, { ...start, callerId: "spoof" })).status, 400);
  assert.equal((await post(member, { ...start, conversationId: group })).status, 404);
  assert.equal((await post(member, { ...meeting, conversationId })).status, 404);
  assert.equal((await post(admin, start)).status, 404);
  const first = await run<CallSetup>(member, start);
  const id = first.call.id;
  const sync = { type: "sync", id, tab: caller, camera: true, needDescription: true, received: 0 } as const;
  const accept = { type: "accept", id, tab: callee } as const;
  const offer = "v=0\r\ns=offer\r\n", answer = "v=0\r\ns=answer\r\n";
  const candidates = [{ candidate: "test-candidate", sdpMid: "0", sdpMLineIndex: 0 }];
  assert.equal((await overview(manager)).incoming, null);
  assert.equal((await post(manager, accept)).status, 409);
  assert.equal((await post(admin, sync)).status, 404);
  assert.equal((await post(admin, accept)).status, 404);
  assert.equal((await post(member, { ...sync, tab: randomUUID() })).status, 409);
  assert.equal((await post(manager, { ...start, tab: callee })).status, 409);
  assert.equal((await post(member, meeting)).status, 409);
  assert.equal((await run<CallSync>(member, { ...sync, description: offer, candidates })).state, "ringing");
  const incoming = await overview(manager);
  assert.equal(incoming.incoming?.id, id);
  assert.equal(incoming.viewerId, first.call.peer.id);
  assert.equal(incoming.incoming.peer.id, (await overview(member)).viewerId);
  assert(!("offer" in incoming.incoming) && !("caller_tab" in incoming.incoming));
  assert.equal((await overview(admin)).incoming, null);
  assert.equal((await post(member, accept)).status, 409);
  assert.equal((await run<CallSetup>(manager, accept)).offer, offer);
  assert.equal((await post(manager, { ...accept, tab: randomUUID() })).status, 409);
  assert.equal((await post(manager, { type: "decline", id })).status, 409);
  assert.equal((await overview(manager)).incoming, null);
  const remote = { ...sync, tab: callee, needDescription: false, camera: false };
  const received = await run<CallSync>(manager, { ...remote, description: answer, sharing: true });
  assert.equal(received.state, "active");
  assert.deepEqual(received.candidates, candidates);
  const connected = await run<CallSync>(member, sync);
  assert.equal(connected.description, answer);
  assert.equal(connected.camera, false);
  assert.equal(connected.sharing, true);
  assert.deepEqual((await run<CallSync>(manager, { ...remote, sharing: false, received: 1 })).candidates, []);
  assert.equal((await run<CallSync>(member, sync)).sharing, false);
  await verifyRecordingDelivery(origin, member, id, caller, first.call.peer.id);
  assert.equal((await post(manager, { type: "end", id, tab: randomUUID() })).status, 409);
  await run(member, { type: "end", id, tab: caller });
  const ended = await run<CallSync>(manager, { ...remote, needDescription: true });
  assert.equal(ended.state, "ended");
  assert(!ended.description && !ended.candidates.length);

  const crossed = await Promise.all([post(member, start), post(manager, { ...start, tab: callee })]);
  assert.deepEqual(crossed.map(r => r.status).sort(), [200, 409]);
  const [from, to, tab] = crossed[0].ok ? [member, manager, caller] : [manager, member, callee];
  const next: CallSetup = await crossed.find(r => r.ok)!.json();
  const retry = { ...sync, id: next.call.id, tab };
  await run(from, { ...retry, description: offer });
  await run(to, { type: "decline", id: next.call.id });
  assert.equal((await run<CallSync>(from, retry)).state, "declined");

  const host = await run<CallSetup>(member, meeting);
  const meetingId = host.call.id;
  const thirdTab = randomUUID();
  const join = { type: "joinMeeting", id: meetingId, tab: callee } as const;
  const leave = { type: "leaveMeeting", id: meetingId, tab: caller } as const;
  type Poll = Extract<CallRequest, { type: "syncMeeting" }>;
  const poll = (tab: string, peers: Poll["peers"] = []): Poll =>
    ({ type: "syncMeeting", id: meetingId, tab, camera: false, sharing: false, peers });
  const room = (state: ChatSync) => state.conversations.find(chat => chat.id === group)?.meeting;
  assert.equal(host.call.groupName, "Launch");
  assert.equal((await overview(member)).incoming, null);
  assert.equal((await overview(admin)).incoming?.id, meetingId);
  assert.equal((await post(member, start)).status, 409);
  assert.equal((await post(manager, { ...meeting, tab: callee })).status, 409);
  assert.equal((await post(member, poll(randomUUID()))).status, 409);
  assert.equal((await post(admin, poll(caller))).status, 409);
  assert.equal((await post(member, { ...leave, tab: randomUUID() })).status, 409);

  // Declining silences one invitation while the others keep ringing.
  await run(admin, { type: "declineMeeting", id: meetingId });
  assert.equal((await overview(admin)).incoming, null);
  assert.equal((await run<MeetingSync>(member, poll(caller))).state, "ringing");
  assert.equal((await overview(manager)).incoming?.groupName, host.call.groupName);
  const invited = await run<CallSetup>(manager, join);
  assert.equal((await post(manager, { ...join, tab: randomUUID() })).status, 409);
  assert.equal((await overview(manager)).incoming, null);
  assert.equal(room(await overview(admin))?.id, meetingId);
  const late = await run<CallSetup>(admin, { ...join, tab: thirdTab });
  assert(host.participantId && invited.participantId && late.participantId);
  assert.equal(new Set([host.participantId, invited.participantId, late.participantId]).size, 3);

  // The third participant can see who is presenting but cannot read another pair's SDP or ICE.
  const a = { cookie: member, tab: caller, id: host.participantId };
  const b = { cookie: manager, tab: callee, id: invited.participantId };
  const [sender, recipient] = a.id < b.id ? [a, b] : [b, a];
  const requestPeer = (participantId: string) => ({ participantId, needDescription: true, received: 0 });
  const send = { ...requestPeer(recipient.id), description: offer, candidates };
  await run(sender.cookie, { ...poll(sender.tab, [send]), sharing: true });
  const other = await run<MeetingSync>(admin, poll(thirdTab, [requestPeer(a.id), requestPeer(b.id)]));
  assert.equal(other.state, "active");
  assert.equal(other.peers.length, 2);
  assert(other.peers.every(peer => !peer.description && !peer.candidates.length));
  assert.equal(other.peers.find(peer => peer.participantId === sender.id)?.sharing, true);
  const incomingOffer = await run<MeetingSync>(recipient.cookie, poll(recipient.tab, [requestPeer(sender.id)]));
  const link = incomingOffer.peers.find(peer => peer.participantId === sender.id);
  assert.equal(link?.description, offer);
  assert.deepEqual(link.candidates, candidates);
  const reply = { ...requestPeer(sender.id), description: answer, received: 1, needDescription: false };
  const acknowledged = await run<MeetingSync>(recipient.cookie, poll(recipient.tab, [reply]));
  assert.deepEqual(acknowledged.peers.find(peer => peer.participantId === sender.id)?.candidates, []);
  const answered = await run<MeetingSync>(sender.cookie, poll(sender.tab, [requestPeer(recipient.id)]));
  assert.equal(answered.peers.find(peer => peer.participantId === recipient.id)?.description, answer);

  await run(member, leave);
  const remaining = await run<MeetingSync>(manager, poll(callee));
  assert.equal(remaining.state, "active");
  assert.deepEqual(remaining.peers.map(peer => peer.participantId), [late.participantId]);
  const rejoined = await run<CallSetup>(member, { ...join, tab: caller });
  assert(rejoined.participantId && rejoined.participantId !== host.participantId);
  const fresh = await run<MeetingSync>(member, poll(caller, [requestPeer(b.id)]));
  assert(fresh.peers.every(peer => !peer.description && !peer.candidates.length));
  await run(member, leave);
  await run(manager, { ...leave, tab: callee });
  assert.equal((await run<MeetingSync>(admin, poll(thirdTab))).state, "ended");
  assert(!room(await overview(admin)));

  const unanswered = await run<CallSetup>(member, { ...meeting, video: true });
  for (const cookie of [admin, manager]) await run(cookie, { type: "declineMeeting", id: unanswered.call.id });
  assert.equal((await run<MeetingSync>(member, { ...poll(caller), id: unanswered.call.id })).state, "declined");
  console.log("Direct and group calls, screen sharing, private signaling and independent departures passed.");

  // Meet is a private invitation. Even though these three people already
  // share a chat, this room must be independent of it and leave no thread.
  const users = [member, manager, admin];
  const before = await Promise.all(users.map(overview));
  const [self, leadId, adminId] = before.map(state => state.viewerId);
  const startRoom = { type: "startRoom" as const, tab: caller, name: "Team review", memberIds: [leadId, adminId], video: true };
  for (const memberIds of [[self, leadId], [adminId, adminId], [leadId], [adminId, randomUUID()], Array(50).fill(leadId)]) {
    assert.equal((await post(member, { ...startRoom, memberIds })).status, 400);
  }
  const standalone = await run<CallSetup>(member, startRoom);
  const roomId = standalone.call.id;
  assert(standalone.participantId);
  assert.equal(standalone.call.conversationId, null);
  assert.equal(standalone.call.groupName, startRoom.name);
  assert.equal((await post(member, startRoom)).status, 409);
  for (const cookie of [manager, admin]) {
    const state = await overview(cookie);
    assert.equal(state.incoming?.id, roomId);
    assert.equal(state.incoming.conversationId, null);
    assert.equal(state.meetings?.[0]?.id, roomId);
    assert(!room(state));
  }
  for (const action of [{ type: "history" }, { type: "send", body: "No chat", nonce: randomUUID() }, { type: "sync" }]) {
    assert.equal((await post(member, { ...action, conversationId: roomId }, "")).status, 404);
  }
  await run(admin, { type: "declineMeeting", id: roomId });
  await run(manager, { ...join, id: roomId });
  const lateRoom = await overview(admin);
  assert.equal(lateRoom.incoming, null);
  assert.equal(lateRoom.meetings?.[0]?.id, roomId);
  await run(admin, { ...join, id: roomId, tab: thirdTab });
  const live = await run<MeetingSync>(member, { ...poll(caller), id: roomId });
  assert.equal(live.peers.length, 2);
  await run(member, { ...leave, id: roomId });
  assert.equal((await run<MeetingSync>(manager, { ...poll(callee), id: roomId })).state, "active");
  await run(manager, { ...leave, tab: callee, id: roomId });
  assert.equal((await run<MeetingSync>(admin, { ...poll(thirdTab), id: roomId })).state, "ended");
  for (const [i, cookie] of users.entries()) {
    const state = await overview(cookie);
    assert.deepEqual(state.meetings, []);
    assert.deepEqual(state.conversations, before[i].conversations);
  }
  assert.equal((await post(manager, { ...join, id: roomId })).status, 404);
  console.log("Temporary meeting invitations, late join, cleanup and unchanged conversation lists passed.");
}
