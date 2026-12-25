import assert from "node:assert/strict";
import { assertSopPdf, type SopDocument } from "../src/lib/sop";
import { exampleDocx } from "./sop-fixture";

// Called only by postgres.integration.ts on its fresh disposable test schema.
export async function verifySop(origin: string, admin: string, reader: string,
  whileBlocked: (check: () => Promise<void>) => Promise<void>) {
  const url = origin + "/api/sop";
  const read = (cookie: string, query = "") => fetch(url + query, { headers: { cookie } });
  const changes = (cookie: string) => ({ cookie, origin, "X-Castle-Request": "workspace" });
  const upload = (cookie: string, file: File, path = "") => {
    const body = new FormData();
    body.append("file", file);
    body.append("title", "Guest Check-In");
    return fetch(url + path, { method: "POST", body, headers: changes(cookie) });
  };
  const remove = (cookie: string, query: string, from = origin) => fetch(url + query, {
    method: "DELETE", headers: { ...changes(cookie), origin: from, "Content-Type": "application/json" },
  });

  assert.equal((await read("")).status, 401);
  assert.deepEqual(await (await read(admin)).json(), { documents: [], canManage: true });
  assert.equal((await upload(admin, new File(["not Word"], "manual.docx"))).status, 422);
  assert.equal((await upload(admin, new File(["not PDF"], "manual.pdf"))).status, 422);
  const word = new File([Uint8Array.from(exampleDocx())], "工作流程.docx");
  assert.equal((await upload(admin, word, "/convert")).status, 404);
  const created = await upload(admin, word);
  assert.equal(created.status, 201, "Word conversion and publication failed");
  const { document }: { document: SopDocument } = await created.json();
  assert(document.id && document.createdAt && document.uploadedBy);
  assert.equal(document.filename, word.name);
  assert.equal(document.source, "docx");
  assert.equal(document.title, "Guest Check-In");
  assert(!("contents" in document));
  assert.deepEqual(await (await read(reader)).json(), { documents: [document], canManage: true });

  const query = "?id=" + document.id;
  assert.equal((await read("", query)).status, 401);
  await whileBlocked(async () => {
    assert.equal((await read(reader)).status, 403);
    assert.equal((await read(reader, query)).status, 403);
    assert.equal((await upload(reader, word)).status, 403);
    assert.equal((await remove(reader, query)).status, 403);
  });
  assert.equal((await remove(admin, query, "https://other.example")).status, 403);
  const view = await read(reader, query);
  assert.equal(view.status, 200);
  assert.equal(view.headers.get("content-type"), "application/pdf");
  assert.match(view.headers.get("cache-control") ?? "", /private.*no-store/);
  assert.match(view.headers.get("content-disposition") ?? "", /^inline; .*\.pdf$/);
  const pdf = new Uint8Array(await view.arrayBuffer());
  assertSopPdf(pdf);
  assert.equal(pdf.byteLength, document.size);
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: pdf.slice() });
  try {
    const firstPage = await (await task.promise).getPage(1);
    const { items } = await firstPage.getTextContent();
    const text = items.map(item => "str" in item ? item.str : "").join("").replace(/\s/g, "");
    assert(text.includes("GuestCheck-In") && text.includes("确认客人到达时间"), "Word conversion lost text");
    assert(text.includes("Check-InStep") && text.includes("ConfirmKeys"), "Word conversion lost table cells");
  } finally { await task.destroy(); }
  const attachment = await read(admin, query + "&download=1");
  assert.match(attachment.headers.get("content-disposition") ?? "", /^attachment; .*\.pdf$/);
  assert.deepEqual(new Uint8Array(await attachment.arrayBuffer()), pdf);
  assert.equal((await remove(reader, query)).status, 200);
  assert.equal((await read(reader, query)).status, 404);

  const copy = await upload(reader, new File([pdf], "Check-in.pdf", { type: "application/pdf" }));
  assert.equal(copy.status, 201);
  const { document: direct } = await copy.json();
  assert.equal(direct.source, "pdf");
  const directQuery = "?id=" + direct.id;
  assert.deepEqual(new Uint8Array(await (await read(reader, directQuery)).arrayBuffer()), pdf);
  assert.equal((await remove(admin, directQuery)).status, 200);
  assert.deepEqual(await (await read(reader)).json(), { documents: [], canManage: true });
  console.log("SOP conversion, PDF storage, access, viewing and removal passed.");
}
