import { browserFiles } from "@/lib/browser-files";
import { assertSopPdf, sopFileInfo, type SopDocument } from "@/lib/sop";

const endpoint = "/api/sop";
const prefix = "sop:";
const writeHeaders = { "X-Castle-Request": "workspace" };
type Library = {documents: SopDocument[]; canManage: boolean};
type LocalEntry = {document: SopDocument; pdf: Blob};

async function request(path: string, options?: RequestInit) {
  const result = await fetch(path, { cache: "no-store", redirect: "error", ...options });
  if (result.ok) return result;
  const body = await result.json().catch(() => null);
  throw new Error(body?.error?.message ?? "Castle could not open the document library. Please retry.");
}

export async function listDocuments(demo: boolean, canManage: boolean): Promise<Library> {
  if (!demo) return (await request(endpoint)).json();
  const entries: LocalEntry[] = await browserFiles("readonly", store =>
    store.getAll(IDBKeyRange.bound(prefix, prefix + "\uffff")));
  return { documents: entries.map(entry => entry.document).sort((a,b) => b.createdAt.localeCompare(a.createdAt)), canManage };
}

export async function uploadDocument(file: File, title: string, demo: boolean, uploadedBy: string): Promise<SopDocument> {
  const info = sopFileInfo(file, title);
  const data = new FormData();
  data.append("file", file);
  data.append("title", info.title);
  const upload = { method: "POST", headers: writeHeaders, body: data };
  if (!demo) return (await (await request(endpoint, upload)).json()).document;
  const pdf = info.source === "pdf" ? new Blob([file], {type:"application/pdf"})
    : await (await request(endpoint + "/convert", upload)).blob();
  assertSopPdf(new Uint8Array(await pdf.arrayBuffer()));
  const document = { ...info, uploadedBy, size: pdf.size, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
  await browserFiles("readwrite", store => store.add({ document, pdf }, prefix + document.id));
  return document;
}

export async function readDocument(id: string, demo: boolean): Promise<Blob> {
  if (!demo) return (await request(endpoint + "?id=" + encodeURIComponent(id))).blob();
  const entry: LocalEntry | undefined = await browserFiles("readonly", store => store.get(prefix + id));
  if (!entry) throw new Error("This document is no longer available.");
  return entry.pdf;
}

export async function deleteDocument(id: string, demo: boolean) {
  if (demo) return browserFiles("readwrite", store => store.delete(prefix + id));
  await request(endpoint + "?id=" + encodeURIComponent(id), {
    method: "DELETE", headers: { ...writeHeaders, "Content-Type": "application/json" },
  });
}
