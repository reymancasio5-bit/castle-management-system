import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import { connect } from "node:tls";
import WebSocket, { createWebSocketStream } from "ws";
import { startBridge } from "./postgres-bridge.mjs";
import { createIdentity } from "./postgres-certs.mjs";

test("only authenticated PostgreSQL TLS clients reach the loopback upstream", { timeout: 15_000 }, async t => {
  const peers = [];
  const echo = createServer(socket => {
    peers.push(socket);
    socket.pipe(socket);
  });
  await once(echo.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    for (const peer of peers) peer.destroy();
    echo.close();
  });

  const servername = "castle-postgres.local";
  const server = createIdentity(servername);
  const client = createIdentity("castle-client.local");
  const token = randomBytes(32).toString("base64url");
  const bridge = await startBridge({ port: echo.address().port, token, ...server, clientCert: client.cert });
  t.after(bridge.close);

  async function open(path = "/postgres", bearer = token) {
    const headers = bearer ? { Authorization: `Bearer ${bearer}` } : {};
    const ws = new WebSocket(bridge.url.replace("http:", "ws:") + path, { headers });
    await once(ws, "open");
    return ws;
  }
  function secure(ws, identity, protocol = "postgresql") {
    return connect({
      socket: createWebSocketStream(ws), servername, ca: server.cert, ...identity, ALPNProtocols: [protocol],
    });
  }

  assert.equal((await fetch(bridge.url + "/postgres")).status, 403);
  await assert.rejects(open("/postgres", ""), /Unexpected server response: 403/);
  await assert.rejects(open("/postgres", randomBytes(32).toString("base64url")), /Unexpected server response: 403/);
  await assert.rejects(open("/postgres?port=5432"), /Unexpected server response: 403/);
  for (const [identity, protocol] of [[{}], [createIdentity("untrusted.local")], [client, "http/1.1"]]) {
    const ws = await open();
    const rejected = once(ws, "close");
    secure(ws, identity, protocol).on("error", () => ws.terminate());
    await rejected;
  }
  assert.equal(peers.length, 0);

  const ws = await open();
  const tls = secure(ws, client);
  await once(tls, "secureConnect");
  assert.equal(tls.getProtocol(), "TLSv1.3");
  assert.equal(tls.alpnProtocol, "postgresql");
  const payload = Buffer.from([0, 1, 13, 10, 255]);
  tls.write(payload);
  const [reply] = await once(tls, "data");
  assert.deepEqual(reply, payload);
  assert.equal(peers.length, 1);
  await Promise.all([once(peers[0], "close"), once(ws, "close"), bridge.close()]);
});
