import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { CallRequest, CallSetup, CallSync } from "../src/lib/calls";
import type { ChatSync } from "../src/lib/messenger";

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
  assert.equal((await post("", start)).status, 401);
  assert.equal((await post(member, start, "/calls", false)).status, 403);
  assert.equal((await post(member, { ...start, callerId: "spoof" })).status, 400);
  assert.equal((await post(member, { ...start, conversationId: group })).status, 404);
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
  const received = await run<CallSync>(manager, { ...remote, description: answer });
  assert.equal(received.state, "active");
  assert.deepEqual(received.candidates, candidates);
  assert.deepEqual((await run<CallSync>(manager, { ...remote, received: 1 })).candidates, []);
  const connected = await run<CallSync>(member, sync);
  assert.equal(connected.description, answer);
  assert.equal(connected.camera, false);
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
}
