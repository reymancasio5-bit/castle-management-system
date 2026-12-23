import "server-only";
import { spawn } from "node:child_process";
import { unzipSync } from "fflate";
import { CastleError } from "../domain";
import { sopMaxBytes } from "../sop";

const invalid = () => new CastleError(
  "This document could not be converted. Save an unprotected Word .docx or export it as a PDF.",
  "INVALID_DOCX", 422,
);

function checkArchive(bytes: Buffer) {
  let expanded = 0;
  const files = new Set<string>();
  try {
    const parts = unzipSync(bytes, { filter(entry) {
      const name = entry.name;
      expanded += entry.originalSize;
      if (expanded > 50 * 1024 * 1024 || files.size >= 2000 || files.has(name) ||
          /(^\/|\\|(^|\/)\.\.(\/|$)|vbaProject|^word\/(?:activeX|embeddings)\/)/i.test(name)) throw invalid();
      files.add(name);
      // Inspect only small XML control files here. Leave content to the isolated worker.
      if (name !== "[Content_Types].xml" && !name.endsWith(".rels")) return false;
      if (entry.originalSize > 512 * 1024) throw invalid();
      return true;
    } });
    if (!files.has("word/document.xml") || !parts["_rels/.rels"] ||
        !parts["[Content_Types].xml"] || !new TextDecoder().decode(parts["[Content_Types].xml"])
          .includes("wordprocessingml.document.main+xml")) throw invalid();
    for (const part of Object.values(parts)) {
      const xml = new TextDecoder().decode(part);
      if (/<!DOCTYPE|<!ENTITY|macroEnabled|vbaProject/i.test(xml)) throw invalid();
      for (const relation of xml.match(/<[^<>]*\bRelationship\b[^<>]*>/gi) ?? []) {
        if (/TargetMode\s*=\s*["']External["']/i.test(relation) &&
            !/\/hyperlink["']/i.test(relation)) throw invalid();
      }
    }
  } catch { throw invalid(); }
}

// Run the embedded engine in a short-lived process outside Next's worker pool.
// No shell, database credentials, upload paths or client code enter the child.
// Use the native PDF renderer so conversion needs no browser or cloud service.
const conversionWorker = String.raw`
  const {readFileSync} = require("node:fs");
  const {OfficeParser} = require("officeparser");
  const font = require.resolve("@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf");
  process.once("message", async bytes => {
    try {
      const document = await OfficeParser.parseOffice(bytes, {
        fileType:"docx", extractAttachments:true, ocr:false,
        decompressionLimits: {
          maxUncompressedBytes:50*1024*1024, maxZipEntries:2000,
          maxXmlElements:300000, maxTableCells:50000,
        },
      });
      // Subset once with HarfBuzz. Re-subsetting this font in the PDF writer
      // can produce selectable Chinese text with missing glyphs on screen.
      const text = (await document.to("text")).value;
      const fallbackFonts = /[^\x00-\x7f]/.test(text)
        ? [await require("subset-font")(readFileSync(font), text, {targetFormat:"truetype"})] : [];
      const {value} = await document.to("pdf", {
        pdfConfig: {engine:"native", fallbackFonts, subsetFonts:false},
      });
      process.send(Buffer.from(value), () => process.exit(0));
    } catch { process.exit(1); }
  });
`;

let converting = false;

export async function convertDocxToPdf(bytes: Buffer): Promise<Buffer> {
  if (bytes.length > sopMaxBytes || bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) throw invalid();
  if (converting) throw new CastleError("Another Word file is being converted. Please retry in a moment.", "BUSY", 429);
  checkArchive(bytes);
  const worker = spawn(process.execPath, [
    "--max-old-space-size=384", "-e", conversionWorker,
  ], {
    env: { NODE_ENV: "production" }, windowsHide: true, stdio: ["ignore","ignore","ignore","ipc"], serialization: "advanced",
  });
  converting = true;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      timeout = setTimeout(() => reject(new CastleError(
        "Conversion took too long. Try a smaller file or upload a PDF.", "CONVERSION_TIMEOUT", 422,
      )), 60_000);
      worker.once("message", data => Buffer.isBuffer(data) ? resolve(data) : reject(invalid()));
      worker.once("error", () => reject(invalid()));
      worker.once("exit", () => reject(invalid()));
      worker.send(bytes, (error: Error | null) => { if (error) reject(invalid()); });
    });
  } finally {
    clearTimeout(timeout);
    if (worker.exitCode === null) worker.kill("SIGKILL");
    converting = false;
  }
}
