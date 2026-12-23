type CellColors = { fill?: string; font?: string };
type ColorMap = Map<string, CellColors>;
export type ImportSheet = { name: string; rows: string[][]; colors?: ColorMap };
type ImportFile = Pick<File, "name" | "size" | "arrayBuffer">;

const MB = 1024 * 1024;
const maxRows = 20_000;
const maxColumns = 512;
const maxCells = 1_000_000;

class ImportLimitError extends Error {
  constructor() {
    super("This spreadsheet is too large. Split it into smaller files or remove unused rows and columns.");
  }
}

function decodeText(bytes: Uint8Array, encoding: string) {
  const [a, b] = bytes;
  const bom = a === 0xff && b === 0xfe ? "utf-16le"
    : a === 0xfe && b === 0xff ? "utf-16be"
    : a === 0xef && b === 0xbb && bytes[2] === 0xbf ? "utf-8" : "";
  const choices = encoding && encoding !== "auto" ? [encoding]
    : bom ? [bom] : ["utf-8", "gb18030", "big5"];
  for (const codec of choices) {
    try {
      // Fatal decoding prevents silently substituting replacement characters.
      const text = new TextDecoder(codec, { fatal: true }).decode(bytes);
      if (!text.includes("\0") && !text.includes("\uFFFD")) return text;
    } catch {
      // A CSV has no required encoding. Try the next candidate if auto-detecting.
    }
  }
  throw new Error("Check the file encoding or save a fresh copy as CSV UTF-8.");
}

// Count separators outside quoted fields. Single-cell titles and group rows
// don't contribute, so they needn't be laid out like the actual data table.
function detectDelimiter(text: string) {
  const candidates = [",", "\t", ";", "|"];
  const scores = candidates.map(() => ({ rows: 0, count: 0, seen: false }));
  let quoted = false, line = 0;
  for (let i = 0; i < text.length && line < 50; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "\n") {
      line++;
      for (const score of scores) score.seen = false;
    }
    const score = scores[candidates.indexOf(c)];
    if (score) {
      score.count++;
      if (!score.seen) score.rows++;
      score.seen = true;
    }
  }
  const best = scores.reduce((a, b) => b.rows > a.rows || (b.rows === a.rows && b.count > a.count) ? b : a);
  return candidates[scores.indexOf(best)];
}

export function parseDelimited(raw: string, delimiter = ","): string[][] {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "", quoted = false, closed = false, cells = 0;
  for (let index = 0; index <= text.length; index++) {
    const char = text[index] ?? "\n";
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[index + 1] === '"') { field += '"'; index++; }
      else { quoted = false; closed = true; }
    } else if (char === delimiter || char === "\n") {
      if (index === text.length && !row.length && !field && !closed) break;
      if (++cells > maxCells || row.length >= maxColumns || rows.length >= maxRows) throw new ImportLimitError();
      row.push(field.trim());
      field = "";
      closed = false;
      if (char === "\n") {
        rows.push(row);
        row = [];
      }
    } else if (char === '"' && !field.trim() && !closed) quoted = true;
    else if (char === '"' || (closed && char.trim())) throw new Error("Check the quotes in row " + (rows.length + 1) + ".");
    else field += char;
  }
  if (quoted) throw new Error("The file ends inside a quoted cell.");
  return rows;
}

function rgb(value?: string) {
  if (value && /^(?:[\da-f]{2})?[\da-f]{6}$/i.test(value)) return "#" + value.slice(-6).toUpperCase();
}

// read-excel-file returns cell values, but not their colours. Reuse the same
// SAX parser on the parts already unpacked for the sparse worksheet checks.
async function inspectWorkbook(bytes: Uint8Array) {
  const [{ unzipSync }, { Parser }] = await Promise.all([import("fflate"), import("saxen")]);
  let expanded = 0;
  const parts = unzipSync(bytes, {
    filter({ name, originalSize }) {
      expanded += originalSize;
      if (expanded > 32 * MB) throw new ImportLimitError();
      return /^xl\/(worksheets\/[^/]+\.xml|styles\.xml|workbook\.xml|_rels\/workbook\.xml\.rels)$/i.test(name);
    },
  });
  function scan(path: string, visit: (tag: string, attrs: Record<string, string>, parents: readonly string[], decode: (s: string) => string) => void) {
    if (!parts[path]) return;
    const parser = new Parser();
    const stack: string[] = [];
    parser.on("openTag", (name, attributes, decode) => {
      if (stack.length >= 256) throw new ImportLimitError();
      const tag = name.slice(name.lastIndexOf(":") + 1);
      visit(tag, attributes(), stack, decode);
      stack.push(tag);
    });
    parser.on("closeTag", () => stack.pop());
    parser.parse(new TextDecoder().decode(parts[path]));
  }

  const styles: CellColors[] = [];
  const sheetNames = new Map<string, string>();
  try {
    const rels = new Map<string, string>();
    scan("xl/_rels/workbook.xml.rels", (tag, a) => {
      if (tag === "Relationship" && a.Target) rels.set(a.Id, a.Target.startsWith("/") ? a.Target.slice(1) : "xl/" + a.Target);
    });
    scan("xl/workbook.xml", (tag, a, _, decode) => {
      const path = rels.get(a["r:id"]);
      if (tag === "sheet" && path && a.name) sheetNames.set(path, decode(a.name));
    });
    const fills: (string | undefined)[] = [], fonts: (string | undefined)[] = [];
    let solid = false;
    scan("xl/styles.xml", (tag, a, parents) => {
      if (fonts.length + fills.length + styles.length > 200_000) throw new ImportLimitError();
      const section = parents[1];
      if (section === "fonts" && tag === "font") fonts.push(undefined);
      if (section === "fonts" && tag === "color") fonts[fonts.length - 1] = rgb(a.rgb);
      if (section === "fills" && tag === "fill") fills.push(undefined);
      if (section === "fills" && tag === "patternFill") solid = a.patternType === "solid";
      if (section === "fills" && tag === "fgColor" && parents.at(-1) === "patternFill" && solid) fills[fills.length - 1] = rgb(a.rgb);
      if (section === "cellXfs" && tag === "xf") {
        const font = fonts[Number(a.fontId)], fill = fills[Number(a.fillId)];
        styles.push({ ...(font && { font }), ...(fill && { fill }) });
      }
    });
  } catch {
    // Optional style metadata must not interfere with importing the values.
    styles.length = 0;
  }

  // The Excel reader expands sparse cells into a rectangle. Check dimensions
  // before that allocation, even when the zip itself is tiny.
  const bySheet = new Map<string, ColorMap>();
  let total = 0;
  for (const path of Object.keys(parts)) {
    if (!path.startsWith("xl/worksheets/")) continue;
    const colors: ColorMap = new Map();
    let height = 0, width = 0, row = 0, column = 0;
    scan(path, (tag, a, parents) => {
      if (parents[1] !== "sheetData") return;
      if (tag === "row") {
        row = Number(a.r) || row + 1;
        column = 0;
      } else if (tag === "c") {
        const address = /^([A-Z]+)(\d+)$/i.exec(a.r);
        if (address) {
          column = 0;
          for (const letter of address[1].toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
          row = Number(address[2]);
        } else column++;
        const style = styles[Number(a.s ?? 0)];
        if (style?.fill || style?.font) colors.set((row - 1) + ":" + (column - 1), style);
      } else return;
      height = Math.max(height, row);
      width = Math.max(width, column);
      if (height > maxRows || width > maxColumns || total + height * width > maxCells) throw new ImportLimitError();
    });
    total += height * width;
    const sheet = sheetNames.get(path);
    if (sheet && colors.size) bySheet.set(sheet, colors);
  }
  return bySheet;
}

async function readWorkbook(bytes: Uint8Array): Promise<ImportSheet[]> {
  try {
    const colors = await inspectWorkbook(bytes);
    const { default: readExcelFile } = await import("read-excel-file/universal-single-thread");
    // Keep numeric IDs as supplied, even above Number.MAX_SAFE_INTEGER.
    const sheets = await readExcelFile(bytes, { parseNumber: value => value });
    // Excel can omit individual cell coordinates. Check the final grid as well.
    let total = 0;
    return sheets.map(({ sheet, data }) => {
      const width = data[0]?.length ?? 0;
      total += data.length * width;
      if (data.length > maxRows || width > maxColumns || total > maxCells) throw new ImportLimitError();
      return {
        name: sheet,
        colors: colors.get(sheet),
        rows: data.map(row => row.map(value => value instanceof Date
          ? value.toISOString().replace(/T00:00:00\.000Z$/, "")
          : String(value ?? ""))),
      };
    });
  } catch (error) {
    if (error instanceof ImportLimitError) throw error;
    throw new Error("Could not read this Excel workbook. Save an unlocked copy as .xlsx and try again.");
  }
}

export async function readImportFile(file: ImportFile, encoding = "auto"): Promise<ImportSheet[]> {
  if (file.size > 10 * MB) throw new Error("Choose a file no larger than 10 MB.");
  if (!/\.(xlsx|csv|tsv|txt)$/i.test(file.name)) throw new Error("Choose an Excel (.xlsx), CSV or TSV file.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let sheets: ImportSheet[];
  if (/\.xlsx$/i.test(file.name)) {
    sheets = await readWorkbook(bytes);
  } else {
    const text = decodeText(bytes, encoding).replace(/\r\n?/g, "\n");
    const separator = /^sep=([,;\t|])\n/i.exec(text);
    const delimiter = separator?.[1] ?? (/\.tsv$/i.test(file.name) ? "\t" : detectDelimiter(text));
    const rows = parseDelimited(text.slice(separator?.[0].length ?? 0), delimiter);
    sheets = [{ name: file.name, rows }];
  }
  if (!sheets.some(sheet => sheet.rows.some(row => row.some(Boolean)))) throw new Error("This file is empty.");
  return sheets;
}
