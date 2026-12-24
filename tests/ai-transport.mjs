// Preloaded in the disposable integration server only. No provider requests leave the machine.
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

assert(process.env.CASTLE_TEST_URL?.startsWith("http://127.0.0.1:"));
const key = randomBytes(32).toString("hex");
process.env.OPENAI_API_KEY = key;
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes("openai.com")) return original(input, init);
  const request = new Request(input, init);
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert(request.headers.get("authorization") === "Bearer " + key);
  assert(!request.headers.has("cookie"));
  const body = await request.json();
  assert(!JSON.stringify(body).includes(key));
  assert.equal(body.store, false);
  assert(!body.tools && body.max_output_tokens <= 640);
  const { workspace, message, listing } = JSON.parse(body.input);
  assert(!/castle\.example|Garden suite|Maple Lane|garden gate|property-owner|password_hash/i.test(body.input));
  if (message === "provider error") return Response.json({ error: { message: key } }, { status: 401 });
  if (message === "empty answer") return Response.json({ status: "completed", output: [] });
  if (message === "incomplete") return Response.json({ status: "incomplete", output: [] });
  const text = message === "sensitive output" ? key : listing
    ? listing.stage + " — review the first open item."
    : "Open tasks: " + workspace.tasks.visible.open + ". Check follow-ups.";
  return Response.json({ status: "completed", id: key, output: [
    { type: "reasoning", summary: [] },
    { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
  ] });
};
