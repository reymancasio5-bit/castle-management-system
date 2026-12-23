import { CastleError } from "./domain";

export type SopDocument = {
  id: string;
  title: string;
  filename: string;
  source: "pdf" | "docx";
  size: number;
  uploadedBy: string;
  createdAt: string;
};

export const sopMaxBytes = 10 * 1024 * 1024;
const unsafeCharacters = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;

export function sopFileInfo(file: File, title?: string): Pick<SopDocument, "title" | "filename" | "source"> {
  if (!file.size) throw new CastleError("Choose a document that is not empty.", "EMPTY_FILE");
  if (file.size > sopMaxBytes) throw new CastleError("Choose a document up to 10 MiB.", "TOO_LARGE", 413);
  const filename = file.name.trim();
  if (filename.length > 255 || /[/\\]/u.test(filename) || unsafeCharacters.test(filename)) {
    throw new CastleError("Choose a valid file name of up to 255 characters.", "INVALID_FILENAME");
  }
  const extension = /\.(pdf|docx)$/i.exec(filename);
  if (!extension) throw new CastleError("Choose a PDF or Word .docx file.", "INVALID_FORMAT", 415);
  const label = title?.trim() || filename.slice(0, extension.index).trim();
  if (!label || label.length > 180 || unsafeCharacters.test(label)) {
    throw new CastleError("Enter a document title of up to 180 characters.", "INVALID_TITLE");
  }
  return { title: label, filename, source: extension[1].toLowerCase() === "pdf" ? "pdf" : "docx" };
}

// Check both ends without decoding the document's images or embedded fonts.
// Word conversion may increase size. The same limit is enforced by PostgreSQL.
export function assertSopPdf(bytes: Uint8Array) {
  if (bytes.byteLength > 2 * sopMaxBytes) {
    throw new CastleError("The resulting PDF exceeds 20 MiB. Try reducing the images in your document.", "TOO_LARGE", 413);
  }
  const decoder = new TextDecoder();
  if (!/^%PDF-(?:1\.\d|2\.0)/.test(decoder.decode(bytes.subarray(0, 8))) ||
      !/%%EOF\s*$/.test(decoder.decode(bytes.subarray(-1024)))) {
    throw new CastleError("This PDF appears damaged or incomplete. Try exporting it again.", "INVALID_PDF", 422);
  }
}
