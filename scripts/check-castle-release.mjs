import { setTimeout as pause } from "node:timers/promises";

const origin = "https://castle.srv2303194.hstgr.cloud";
const attempts = 5;

async function checkRelease() {
  // Share a deadline across the whole attempt, including response bodies.
  const signal = AbortSignal.timeout(12_000);
  const request = (path, method = "GET") => fetch(origin + path, {
    method, signal, redirect: "error", cache: "no-store", credentials: "omit",
  });
  const home = await request("/");
  if (home.status !== 200) return "Homepage returned HTTP " + home.status;
  const html = await home.text();
  if (!/<title[^>]*>Castle\b/i.test(html)) return "Castle page title missing";

  const workspace = await request("/api/workspace");
  if (workspace.status !== 401) return "Expected a protected workspace, received HTTP " + workspace.status;
  if ((await workspace.json()).error?.code !== "SIGN_IN_REQUIRED") return "Unexpected sign-in response";

  const paths = [...new Set(Array.from(
    html.matchAll(/(?:src|href)=["'](\/_next\/static\/[^"']+?\.(?:js|css)(?:\?[^"']*)?)["']/gi),
    match => match[1].replaceAll("&amp;", "&"),
  ))];
  if (!paths.some(path => /\.js(\?|$)/.test(path)) || !paths.some(path => /\.css(\?|$)/.test(path))) {
    return "Missing JavaScript or stylesheet references";
  }
  for (let i = 0; i < paths.length; i += 5) {
    const batch = paths.slice(i, i + 5);
    const responses = await Promise.all(batch.map(path => request(path, "HEAD")));
    for (const [index, response] of responses.entries()) {
      if (response.status !== 200) return "Static asset returned HTTP " + response.status;
      const mime = response.headers.get("content-type")?.split(";")[0].toLowerCase();
      const css = /\.css(\?|$)/.test(batch[index]);
      if (css ? mime !== "text/css" : !["text/javascript", "application/javascript"].includes(mime)) {
        return "Unexpected static asset content type";
      }
    }
  }
  console.log("Castle HTTPS, sign-in protection and %d static assets verified.", paths.length);
}

for (let attempt = 1; attempt <= attempts; attempt++) {
  // Never print response bodies, headers or raw network errors to the workflow log.
  const failure = await checkRelease().catch(() => "Request failed, timed out or returned invalid data");
  if (!failure) break;
  console.error("Castle check %d/%d failed. %s.", attempt, attempts, failure);
  if (attempt === attempts) process.exitCode = 1;
  else await pause(3_000);
}
