// Preloaded in the disposable integration server only. No provider requests leave the machine.
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

assert(process.env.CASTLE_TEST_URL?.startsWith("http://127.0.0.1:"));
const key = randomBytes(32).toString("hex");
process.env.OPENAI_API_KEY = key;
const original = globalThis.fetch;

function completed(text) {
  return Response.json({ status: "completed", id: key, output: [
    { type: "reasoning", summary: [], content: null },
    { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
  ] });
}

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
    assert(file instanceof Blob && file.size > 44 && file.size <= 10 * 1024 * 1024);
    assert.equal(file.type, "audio/wav");
    assert.equal(file.name, "speech.wav");
    const header = Buffer.from(await file.slice(0, 44).arrayBuffer());
    assert.equal(header.toString("ascii", 0, 4), "RIFF");
    assert.equal(header.toString("ascii", 8, 16), "WAVEfmt ");
    assert.equal(header.readUInt16LE(20), 1);
    assert.equal(header.readUInt16LE(22), 1);
    assert.equal(header.readUInt32LE(24), 16_000);
    assert.equal(header.readUInt16LE(34), 16);
    assert.equal(header.readUInt32LE(40), file.size - 44);
    // Synthetic HTTP fixtures put the simulated speech after the PCM header.
    const sample = await file.slice(44, 160).text();
    if (sample.startsWith("speech:")) return Response.json({ text: sample.slice(7).split("\0", 1)[0] });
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
  if ("transcript" in context) {
    assert.equal(body.model, "gpt-5.4-mini");
    assert.match(body.instructions, /summar/i);
    assert.equal(typeof body.input, "string");
    assert.deepEqual(Object.keys(context), ["transcript"]);
    if (context.transcript === "[00:00] Test Analyst: Summary outage.") {
      return Response.json({ error: { message: "private provider details" } }, { status: 503 });
    }
    if (context.transcript === "[00:01] Test Analyst: How about Tuesday?\n[00:04] Task Lead: Friday works better.\n\n" +
        "[00:00] Test Analyst: Friday was confirmed.") {
      return completed("The team chose Friday instead of Tuesday.");
    }
    // A summary of just the first or last part must not pass the multipart delivery checks.
    const parts = context.transcript.split("\n\n");
    assert(parts.length >= 1 && parts.length <= 3);
    for (const line of parts.flatMap(part => part.split("\n"))) {
      assert.match(line, /^\[\d{2}:[0-5]\d\] (Alex Reed|Jamie Lee|Morgan Davis|Riley Chen): Castle test meeting transcript\.$/);
    }
    return completed("The team agreed to a Friday inspection. René will confirm the time for unit " + parts.length + ".");
  }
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
  return completed(text);
};
