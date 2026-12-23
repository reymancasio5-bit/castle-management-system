import { parseDelimited } from "./import-reader";

export type CsvFile = {headers: string[]; rows: string[][]};

// Strict flat CSV for callers that require equal-width records.
export function parseCsv(raw: string): CsvFile {
  const [headers, ...rows] = parseDelimited(raw.replace(/^\uFEFF/, "")).filter(row => row.some(Boolean));
  if (!rows.length) throw new Error("Include column headings and at least one row of data.");
  const invalid = rows.findIndex(row => row.length !== headers.length);
  if (invalid >= 0) throw new Error("Row " + (invalid + 2) + " has a different number of columns.");
  return {headers, rows};
}
