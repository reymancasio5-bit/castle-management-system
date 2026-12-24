import { attachmentAnalysisIssue, attachmentFormat } from "../ai";
import { CastleError } from "../domain";

const invalid = () => new CastleError(
  "This file is unreadable or does not match its extension. Export it as UTF-8 text or PDF and try again.",
  "AI_UNREADABLE_FILE", 422,
);

function readText(bytes: Buffer) {
  const bom = bytes.length >= 2 ? bytes.readUInt16BE(0) : 0;
  const encoding = bom === 0xfffe ? "utf-16le" : bom === 0xfeff ? "utf-16be" : "utf-8";
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    // Some meeting tools export legacy Simplified Chinese text on Windows.
    if (encoding !== "utf-8") throw invalid();
    try { text = new TextDecoder("gb18030", { fatal: true }).decode(bytes); }
    catch { throw invalid(); }
    if (!/\p{Script=Han}/u.test(text)) throw invalid();
  }
  // Reject binary data disguised as text. Keep tabs and line breaks in transcripts.
  if (!text.trim() || /[^\P{Cc}\t\r\n]/u.test(text)) throw invalid();
  return text;
}

// Files come from the authorized database row. Never follow a URL, trust a
// browser MIME type or forward the original name, which may identify a property.
export function prepareAttachment({ name, contents }: { name: string; contents: Buffer }) {
  const issue = attachmentAnalysisIssue({ name, size: contents.length });
  if (issue) throw new CastleError(issue, "AI_UNSUPPORTED_FILE", 422);
  const format = attachmentFormat(name);
  if (format === "text") return readText(contents);

  if (format === "pdf" || format === "docx" || format === "pptx") {
    let mime = "application/pdf";
    if (format === "pdf") {
      if (contents.toString("latin1", 0, 5) !== "%PDF-") throw invalid();
    } else {
      const part = format === "docx" ? "word/document.xml" : "ppt/presentation.xml";
      if (contents.toString("hex", 0, 4) !== "504b0304" ||
          !contents.includes("[Content_Types].xml") || !contents.includes(part)) throw invalid();
      mime = "application/vnd.openxmlformats-officedocument." +
        (format === "docx" ? "wordprocessingml.document" : "presentationml.presentation");
    }
    return {
      type: "input_file", filename: "attachment." + format,
      file_data: "data:" + mime + ";base64," + contents.toString("base64"),
    };
  }

  const signature = contents.toString("hex", 0, 8);
  const image = (format === "png" && signature === "89504e470d0a1a0a") ||
    (format === "jpeg" && signature.startsWith("ffd8ff")) ||
    (format === "webp" && signature.startsWith("52494646") && contents.toString("latin1", 8, 12) === "WEBP");
  if (!image) throw invalid();
  return { type: "input_image", image_url: "data:image/" + format + ";base64," + contents.toString("base64"), detail: "auto" };
}
