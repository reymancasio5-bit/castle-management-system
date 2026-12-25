// Preloaded in the disposable integration server only. No provider requests leave the machine.
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

assert(process.env.CASTLE_TEST_URL?.startsWith("http://127.0.0.1:"));
const key = randomBytes(32).toString("hex");
process.env.OPENAI_API_KEY = key;
const original = globalThis.fetch;

function attachmentKind(body, context) {
  if (!Array.isArray(body.input) && context.attachment === undefined) return;
  assert.match(body.instructions, /attach|document|uploaded file/i);
  assert.equal(context.listing.stage, "Listing Preparation");
  assert(!/actorName|actorId|fileId|listingId|\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/i.test(JSON.stringify(context)));
  if (typeof body.input === "string") {
    assert.deepEqual(Object.keys(context).sort(), ["attachment", "listing"]);
    assert.equal(Buffer.byteLength(context.attachment), 141108);
    assert(context.attachment.startsWith("会议记录\n业主：周五完成清洁。"));
    assert(context.attachment.endsWith("会议结束：钥匙交接推迟至周一。"));
    return "Transcript";
  }
  assert.deepEqual(Object.keys(context), ["listing"]);
  assert.equal(body.input.length, 1);
  const [{ role, content }] = body.input;
  assert.equal(role, "user");
  assert.equal(content.length, 2);
  assert.equal(content[0].type, "input_text");
  const file = content[1];
  if (file.type === "input_file") {
    assert.equal(file.filename, "attachment.pdf");
    assert(file.file_data.startsWith("data:application/pdf;base64,JVBERi0"));
    return "PDF";
  }
  assert.equal(file.type, "input_image");
  assert.equal(file.detail, "auto");
  assert(file.image_url.startsWith("data:image/png;base64,iVBORw0KGgo"));
  return "Image";
}

globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes("openai.com")) return original(input, init);
  const request = new Request(input, init);
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert(request.headers.get("authorization") === "Bearer " + key);
  assert(!request.headers.has("cookie"));
  if (url === "https://api.openai.com/v1/audio/transcriptions") {
    const form = await request.formData();
    assert.deepEqual([...form.keys()].sort(), ["file", "model"]);
    assert.equal(form.get("model"), "gpt-transcribe");
    const file = form.get("file");
    assert(file instanceof Blob && file.size > 0 && file.size <= 10 * 1024 * 1024);
    assert(["audio/webm", "audio/mp4"].includes(file.type));
    assert.equal(file.name, file.type === "audio/mp4" ? "audio.mp4" : "audio.webm");
    return Response.json({ text: "Castle test meeting transcript.", languages: [{ code: "en" }] });
  }
  assert.equal(url, "https://api.openai.com/v1/responses");
  const body = await request.json();
  assert(!JSON.stringify(body).includes(key));
  assert.equal(body.store, false);
  assert(!body.tools && body.max_output_tokens <= 640);
  const context = JSON.parse(Array.isArray(body.input) ? body.input[0].content[0].text : body.input);
  const { workspace, message, listing } = context;
  const encoded = JSON.stringify(body.input);
  assert(!/castle\.example|Garden suite|Maple Lane|garden gate|property-owner|password_hash/i.test(encoded));
  assert(!/Private onboarding document contents|Owner agreement|Garden evidence|Private upload|Bearer /i.test(encoded));
  const kind = attachmentKind(body, context);
  const providerError = (status, code) => {
    const privateValue = "private-provider-" + randomBytes(16).toString("hex");
    return Response.json({ error: {
      code: code ?? privateValue, type: privateValue, message: privateValue + " " + key,
    } }, { status });
  };
  if (message === "provider error") return providerError(401);
  if (message === "no access") return providerError(403);
  if (message === "missing model") return providerError(404, "model_not_found");
  if (message === "no quota") return providerError(429, "insufficient_quota");
  if (message === "rate limit") return providerError(429, "rate_limit_exceeded");
  if (message === "empty answer") return Response.json({ status: "completed", output: [] });
  if (message === "incomplete") return Response.json({
    status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
    output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Unfinished answer" }] }],
  });
  const text = message === "sensitive output" ? key : kind ? kind + " — confirm the follow-up." : listing
    ? listing.stage + " — review the first open item."
    : "Open tasks: " + workspace.tasks.visible.open + ". Check follow-ups.";
  return Response.json({ status: "completed", id: key, output: [
    { type: "reasoning", summary: [], content: null },
    { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
  ] });
};
