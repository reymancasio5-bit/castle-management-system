import assert from "node:assert/strict";
import test from "node:test";
import { fullPage, hasPage } from "../src/lib/page-access";
import { assertSopPdf, sopFileInfo, sopMaxBytes } from "../src/lib/sop";

test("SOP titles preserve multilingual names and respect custom labels", () => {
  const original = new File(["word"], "前台.工作流程.DOCX");
  assert.deepEqual(sopFileInfo(original), {
    source: "docx", filename: original.name, title: "前台.工作流程",
  });
  const pdf = new File(["file"], "Révision.PDF");
  assert.deepEqual(sopFileInfo(pdf, "  Office Review  "), {
    source: "pdf", filename: pdf.name, title: "Office Review",
  });
});

test("SOP uploads reject excessive size, unsafe names and unsupported formats", () => {
  assert.throws(() => sopFileInfo(new File([], "empty.pdf")), { code: "EMPTY_FILE" });
  assert.throws(() => sopFileInfo(new File([new Uint8Array(sopMaxBytes + 1)], "large.pdf")), { status: 413 });
  for (const name of ["manual.doc", "manual.pdf.exe", "macro.docm", "example.xhtml"]) {
    assert.throws(() => sopFileInfo(new File(["x"], name)), { status: 415 });
  }
  for (const name of ["../manual.pdf", "file\\manual.pdf", "data\r\n.pdf", "input\u202e.pdf", "x".repeat(255) + ".pdf"]) {
    assert.throws(() => sopFileInfo(new File(["x"], name)), { code: "INVALID_FILENAME" });
  }
  const file = new File(["x"], "manual.pdf");
  for (const title of ["t".repeat(181), "a\0b", "a\nb"]) {
    assert.throws(() => sopFileInfo(file, title), { code: "INVALID_TITLE" });
  }
});

test("SOP validation checks PDF signatures and output limits", () => {
  const bytes = (input: string) => new TextEncoder().encode(input);
  assertSopPdf(bytes("%PDF-1.7\n%%EOF\r\n"));
  for (const body of ["<html>%%EOF", "%PDF-1.5\n", "PK\x03\x04\n%%EOF", "%PDF-2.0\n%%EOF\n<script>"]) {
    assert.throws(() => assertSopPdf(bytes(body)), { code: "INVALID_PDF" });
  }
  assert.throws(() => assertSopPdf(new Uint8Array(sopMaxBytes * 2 + 1)), { status: 413 });
});

test("active members with inherited or explicit SOP access can manage files", () => {
  const reader = { role: "Employee", team: "Operations" } as const;
  assert(hasPage(reader, "sop"));
  assert(fullPage(reader, "sop"));
  assert(!hasPage({ ...reader, pageAccess: { sop: false } }, "sop"));
  assert(!fullPage({ ...reader, pageAccess: { sop: false } }, "sop"));
  assert(fullPage({ ...reader, pageAccess: { sop: true } }, "sop"));
  assert(fullPage({ ...reader, role: "Administrator" }, "sop"));
  assert(!hasPage({ ...reader, role: "Administrator", accessStatus: "deactivated" }, "sop"));
});
