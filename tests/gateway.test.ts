import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { readWorkspace, postCommand, type GatewayConfig } from "../src/lib/gateway";
import { createSeed } from "../src/lib/seed";

const origin = "https://castle.example";
const api: GatewayConfig = { mode: "api", baseUrl: "https://backend.example/v1" };
const get = (cookie = "") => new NextRequest(origin + "/api/workspace", { headers: { cookie } });
function post(body: unknown, overrides: Record<string, string> = {}) {
  return new NextRequest(origin + "/api/commands", { method: "POST", headers: {
    origin, "content-type": "application/json", "x-castle-request": "workspace",
    cookie: "__Host-castle_session=synthetic-test-id; unrelated=other-value", ...overrides,
  }, body: JSON.stringify(body) });
}

test("configuration errors in API mode surface before any attempt to load data", async () => {
  for (const config of [{ mode: "api" }, { mode: "other" }, { mode: "api", baseUrl: "invalid" }, { mode: "api", baseUrl: "http://public.example/v1" }]) {
    const response = await readWorkspace(get(), config);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "SETUP_ERROR");
    assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
  }
  assert.equal((await readWorkspace(get(), api)).status, 401);
});

test("demo mode returns synthetic data and leaves server state read-only", async () => {
  const response = await readWorkspace(get(), {});
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.mode, "demo");
  assert.equal(payload.workspace.tasks.length, 35);
  assert.equal((await postCommand(post({ type: "readAll" }), { mode: "demo" })).status, 409);
});

test("gateway validates mutation origin, content type, command and acting identity", async () => {
  assert.equal((await postCommand(post({ type: "readAll" }, { origin: "https://other.example" }), api)).status, 403);
  assert.equal((await postCommand(post({ type: "readAll" }, { "x-castle-request": "" }), api)).status, 403);
  assert.equal((await postCommand(post({ type: "readAll" }, { "content-type": "text/plain" }), api)).status, 415);
  assert.equal((await postCommand(post({ type: "readAll", demoActorId: "e1" }), api)).status, 400);
  assert.equal((await postCommand(post({ type: "readAll", url: "https://unrelated.example" }), api)).status, 400);
});

test("gateway calls the fixed upstream route, forwards only the session cookie and validates API responses", async t => {
  let url, options;
  const upstream = t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    url = String(input);
    options = init;
    return Response.json(createSeed());
  });
  const response = await postCommand(post({ type: "readAll" }), api);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).mode, "api");
  assert.equal(url, "https://backend.example/v1/commands");
  const request = options as RequestInit | undefined;
  assert.equal(request?.cache, "no-store");
  assert.equal(request?.redirect, "error");
  assert.equal(new Headers(request?.headers).get("cookie"), "__Host-castle_session=synthetic-test-id");
  upstream.mock.mockImplementation(async () => Response.json({ viewerId: "e1" }));
  const invalid = await readWorkspace(get("__Host-castle_session=synthetic-test-id"), api);
  assert.equal(invalid.status, 502);
  assert.equal((await invalid.json()).error.code, "INVALID_RESPONSE");
});
