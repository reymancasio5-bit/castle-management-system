import { CastleError, errorEnvelope } from "./domain";

type DeleteFile = { id: string; fileId: string };

export async function requestFile(url: string, body?: FormData | DeleteFile) {
  const upload = body instanceof FormData;
  const response = await fetch(url, {
    method: upload ? "POST" : body ? "DELETE" : "GET",
    body: upload ? body : body ? JSON.stringify(body) : undefined,
    credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "X-Castle-Request": "workspace", ...(!upload && body && { "Content-Type": "application/json" }) },
  }).catch(() => { throw new CastleError("Could not reach Castle. Check your connection and retry.", "UNREACHABLE", 503); });
  if (!response.ok) {
    const result = errorEnvelope.safeParse(await response.json().catch(() => null));
    if (response.status === 401) window.location.reload();
    throw new CastleError(result.data?.error.message ?? "Castle could not complete the file request.",
      result.data?.error.code, response.status);
  }
  return response;
}

export function downloadBlob(file: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
