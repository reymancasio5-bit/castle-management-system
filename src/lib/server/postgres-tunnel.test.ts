import assert from "node:assert/strict";
import test from "node:test";
import { tunnelPoolConfig } from "./postgres-tunnel";

const settings = {
  origin: "https://sample.trycloudflare.com", token: "x".repeat(43),
  user: "app", database: "db", password: "test-only",
  ca: "-----BEGIN CERTIFICATE-----", cert: "-----BEGIN CERTIFICATE-----",
  key: "-----BEGIN PRIVATE KEY-----",
};
const encode = (value: typeof settings) => Buffer.from(JSON.stringify(value)).toString("base64url");

test("tunnel connections require a fresh stream and verified TLS to the local bridge", () => {
  const config = tunnelPoolConfig(encode(settings));
  assert.equal(typeof config.stream, "function");
  assert.equal(config.sslnegotiation, "direct");
  assert.equal(config.host, "castle-postgres.local");
  assert.deepEqual(config.ssl, {
    cert: settings.cert, ca: settings.ca, key: settings.key, minVersion: "TLSv1.3", rejectUnauthorized: true,
  });
});

test("invalid settings cannot forward tunnel credentials outside the Quick Tunnel origin", () => {
  for (const origin of [
    "http://sample.trycloudflare.com", "https://sample.trycloudflare.com.example.org",
    "https://sample.trycloudflare.com@example.org", "https://127.0.0.1:4443", "https://sample.trycloudflare.com/other",
  ]) {
    assert.throws(() => tunnelPoolConfig(encode({ ...settings, origin })));
  }
  assert.throws(() => tunnelPoolConfig(encode({ ...settings, token: "" })));
  assert.throws(() => tunnelPoolConfig(encode({ ...settings, key: "" })));
});
