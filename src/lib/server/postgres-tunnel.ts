import type { PoolConfig } from "pg";
import { WebSocket, createWebSocketStream } from "ws";
import { z } from "zod";

// A Quick Tunnel address can change owners. Only trust this run's inner TLS
// certificate, even after a successful WebSocket upgrade at Cloudflare.
const settings = z.strictObject({
  origin: z.string().regex(/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/),
  token: z.string().regex(/^[\w-]{43}$/),
  user: z.string().min(1),
  database: z.string().min(1),
  password: z.string().min(1),
  ca: z.string().startsWith("-----BEGIN CERTIFICATE-----"),
  cert: z.string().startsWith("-----BEGIN CERTIFICATE-----"),
  key: z.string().startsWith("-----BEGIN PRIVATE KEY-----"),
});

export function tunnelPoolConfig(encoded: string): PoolConfig {
  const { origin, token, user, database, password, ca, cert, key } =
    settings.parse(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")));
  return {
    host: "castle-postgres.local", user, database, password,
    ssl: { ca, cert, key, minVersion: "TLSv1.3", rejectUnauthorized: true },
    sslnegotiation: "direct",
    max: 3, idleTimeoutMillis: 5000, connectionTimeoutMillis: 12000, query_timeout: 25000,
    stream: () => postgresStream(origin.replace("https:", "wss:") + "/postgres", token),
  };
}

// pg calls its stream factory once for each new connection, then uses the
// socket's connect event to start TLS. ws starts connecting in its constructor.
export function postgresStream(url: string, token: string) {
  const socket = new WebSocket(url, {
    headers: { Authorization: "Bearer " + token },
    handshakeTimeout: 8000, perMessageDeflate: false, followRedirects: false,
  });
  const stream = createWebSocketStream(socket);
  return Object.assign(stream, {
    setNoDelay: () => stream,
    connect: () => socket.once("open", () => stream.emit("connect")),
  });
}
