/** Board cells can contain JSON lists or one plain value pasted into the editor. */
export function readList(value: string): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === "string");
  } catch { /* Plain, pasted values can stand alone. */ }
  return [value];
}

export function packList(list: string[]): string {
  return list.length ? JSON.stringify(list) : "";
}

export function readAttachments(value: string): { name: string; key: string }[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter(entry => typeof entry?.key === "string" && typeof entry.name === "string");
  } catch { /* Malformed values have no downloadable file. */ }
  return [];
}
