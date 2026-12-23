// Local sample server only. No exports, filenames or generated data go into the app bundle.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename } from "node:path";
import next from "next";
import { readImportFile } from "../src/components/boards/import-reader";
import { structureSheet } from "../src/components/boards/import-structure";
import { defaultOptions, planImport } from "../src/components/boards/import-plan";
import { workspaceSchema, type BoardImportCommand } from "../src/lib/domain";
import { createSeed } from "../src/lib/seed";
import { applyCommand } from "../src/lib/mock-api";

// Include the first eight items of each group and an example discussion if available.
function sampleRows(rows: BoardImportCommand["rows"]) {
  const counts = new Map<string,number>();
  const discussions = new Set<string>();
  const included = new Set<string>();
  for (const row of rows) {
    const key = row.groupId ?? "";
    const count = counts.get(key) ?? 0;
    counts.set(key, count+1);
    const discussion = !!row.updates?.length && !discussions.has(key);
    if (discussion) discussions.add(key);
    if (count < 8 || discussion) {
      included.add(row.id);
      if (row.parentId) included.add(row.parentId);
    }
  }
  return rows.filter(row => included.has(row.id));
}

async function main() {
  const paths = process.argv.slice(2);
  if (!paths.length) throw new Error("Pass one or more paths to CSV or XLSX exports.");
  // Overwrite any inherited setting before Next loads local environment files.
  process.env.CASTLE_DATA_MODE = "demo";
  let workspace = createSeed();
  for (const path of paths) {
    const file = new File([new Uint8Array(await readFile(path))], basename(path));
    const sheets = await readImportFile(file);
    const sheet = structureSheet(sheets, 0);
    const options = defaultOptions(sheet, file.name);
    const {command} = planImport(sheet, {...options, shared:true});
    const rows = sampleRows(command.rows);
    workspace = workspaceSchema.parse(applyCommand(workspace, {...command, rows}));
    console.log(sheet.source, "·", rows.length, "sample rows of", command.rows.length);
  }

  const hostname = "127.0.0.1";
  const port = Number(process.env.CASTLE_DEMO_PORT || 3218);
  const app = next({dev:false, hostname, port});
  await app.prepare();
  const handle = app.getRequestHandler();
  const data = JSON.stringify({mode:"demo", workspace});
  createServer((req, res) => {
    // Allow opening the demo from a link. Only the HTML shell can be a cross-site navigation.
    const openPage = req.method === "GET" && req.url === "/" &&
      req.headers["sec-fetch-mode"] === "navigate" && req.headers["sec-fetch-dest"] === "document";
    if (req.headers.host !== hostname + ":" + port || (req.headers["sec-fetch-site"] === "cross-site" && !openPage)) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === "GET" && req.url === "/api/workspace") {
      res.writeHead(200, {"Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store",
        "Cross-Origin-Resource-Policy":"same-origin", "X-Content-Type-Options":"nosniff"}).end(data);
      return;
    }
    void handle(req, res);
  }).listen(port, hostname, () => console.log("Local import demo at http://" + hostname + ":" + port + "/#castle/board"));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
