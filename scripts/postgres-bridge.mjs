import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { connect } from "node:net";
import { createServer as createTlsServer } from "node:tls";
import { createWebSocketStream, WebSocketServer } from "ws";

const host = "127.0.0.1";
const limit = 16;

export async function startBridge({ port, token, key, cert, clientCert }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid local PostgreSQL port.");
  if (!key || !cert || !clientCert) throw new Error("The bridge requires server credentials and a client certificate.");
  const bytes = typeof token === "string" ? Buffer.from(token, "base64url") : Buffer.alloc(0);
  if (bytes.length !== 32 || bytes.toString("base64url") !== token || new Set(bytes).size === 1) {
    throw new Error("Generate a fresh bridge token from 32 random bytes encoded as base64url.");
  }
  const expected = Buffer.from(`Bearer ${token}`);
  const http = createServer({ headersTimeout: 10_000, requestTimeout: 10_000 }, (_, response) => {
    response.writeHead(403, { Connection: "close" }).end();
  });
  const ws = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024, perMessageDeflate: false });
  const upstreams = new Set();

  // This TLS server has no listening port. Only authenticated WebSockets reach it.
  const tls = createTlsServer({
    key, cert, ca: clientCert, requestCert: true, rejectUnauthorized: true,
    minVersion: "TLSv1.3", ALPNProtocols: ["postgresql"], handshakeTimeout: 10_000,
  }, client => {
    if (!http.listening || !client.authorized || client.alpnProtocol !== "postgresql" || upstreams.size >= limit) {
      return client.destroy();
    }
    const db = connect({ host, port, noDelay: true });
    upstreams.add(db);
    const stop = () => {
      client.destroy();
      db.destroy();
    };
    client.on("error", stop).once("close", stop);
    db.on("error", stop).once("close", () => {
      upstreams.delete(db);
      client.destroy();
    });
    db.setTimeout(5000, stop);
    db.once("connect", () => {
      db.setTimeout(90_000);
      client.pipe(db).pipe(client);
    });
  });
  tls.on("tlsClientError", (_, client) => client.destroy());

  http.on("upgrade", (request, socket, head) => {
    socket.once("error", () => socket.destroy());
    const deny = status => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      () => socket.destroy());
    const provided = Buffer.from(request.headers.authorization ?? "");
    if (request.url !== "/postgres" || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return deny("403 Forbidden");
    }
    if (ws.clients.size >= limit) return deny("503 Service Unavailable");
    ws.handleUpgrade(request, socket, head, connection => {
      tls.emit("connection", createWebSocketStream(connection));
    });
  });
  await once(http.listen(0, host), "listening");
  let closing;
  return {
    url: `http://${host}:${http.address().port}`,
    close() {
      if (!closing) {
        closing = new Promise(resolve => http.close(resolve));
        http.closeAllConnections();
        ws.close();
        for (const connection of ws.clients) connection.terminate();
        for (const db of upstreams) db.destroy();
      }
      return closing;
    },
  };
}
