import assert from "node:assert/strict";
import test from "node:test";
import { zipSync } from "fflate";
import { aiRequest, attachmentAnalysisIssue } from "../src/lib/ai";
import { prepareAttachment } from "../src/lib/server/ai-attachment";
import { providerFailure } from "../src/lib/server/ai-failure";

test("the AI route accepts file references only and cannot fetch a user supplied URL", () => {
  const request = { type: "attachment", id: "listing", fileId: crypto.randomUUID() };
  assert.deepEqual(aiRequest.parse(request), request);
  for (const extra of [{ url: "https://example.com/" }, { name: "notes.txt" }, { fileId: "notes.txt" }, { message: "Read this" }]) {
    assert.equal(aiRequest.safeParse({ ...request, ...extra }).success, false);
  }
});

test("a transcript preserves Chinese text, timestamps and final decisions across common encodings", () => {
  const text = "会议记录\r\n00:45\t请确认预订。\nFinal decision: publish tomorrow.";
  const name = "会议.TXT";
  const utf16 = Buffer.from("\ufeff" + text, "utf16le");
  for (const contents of [Buffer.from(text), Buffer.from("\ufeff" + text), utf16, Buffer.from(utf16).swap16()]) {
    assert.equal(prepareAttachment({ name, contents }), text);
  }
  assert.equal(prepareAttachment({ name, contents: Buffer.from([0xd6, 0xd0, 0xce, 0xc4]) }), "中文");
});

test("the text limit is shared with the UI and never silently truncates an oversized file", () => {
  const name = "meeting.vtt";
  const size = 256 * 1024;
  const text = "x".repeat(size - 4) + " end";
  assert.equal(attachmentAnalysisIssue({ name, size }), undefined);
  assert.equal(prepareAttachment({ name, contents: Buffer.from(text) }), text);
  assert.match(attachmentAnalysisIssue({ name, size: size + 1 })!, /256 KiB/);
  assert.throws(() => prepareAttachment({ name, contents: Buffer.from(text + "!") }), { status: 422 });
});

test("analysis rejects empty, binary, mismatched and unsupported files", () => {
  for (const name of ["notes.txt", "scan.pdf", "image.webp", "x.jpg", "logo.png", "file.docx", "slides.pptx", "notes.txt.exe"]) {
    assert.throws(() => prepareAttachment({ name, contents: Buffer.from("binary\0data") }), { status: 422 });
  }
  assert.throws(() => prepareAttachment({ name: "meeting.srt", contents: Buffer.from(" \n\t") }), { status: 422 });
});

test("Office files are sent inline under a neutral name without local extraction", () => {
  for (const [extension, part, mime] of [
    ["docx", "word/document.xml", "wordprocessingml.document"],
    ["pptx", "ppt/presentation.xml", "presentationml.presentation"],
  ]) {
    const contents = Buffer.from(zipSync({ "[Content_Types].xml": new Uint8Array(), [part]: new Uint8Array() }));
    assert.deepEqual(prepareAttachment({ name: "Private owner." + extension, contents }), {
      type: "input_file", filename: "attachment." + extension,
      file_data: "data:application/vnd.openxmlformats-officedocument." + mime + ";base64," + contents.toString("base64"),
    });
  }
});

test("attachment errors distinguish file limits, bad files and OpenAI account issues", () => {
  assert.equal(providerFailure(400, { code: "context_length_exceeded" }, true).code, "AI_FILE_TOO_LONG");
  assert.equal(providerFailure(400, { code: "invalid_image" }, true).code, "AI_UNREADABLE_FILE");
  assert.equal(providerFailure(401, { code: "invalid_api_key" }, true).code, "AI_AUTH_FAILED");
});
