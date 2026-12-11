import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  CastleError, commandSchema, errorEnvelope, workspaceSchema, type Command, type DataMode,
} from "./domain";
import { createSeed } from "./seed";

const headers = { "Cache-Control": "private, no-store, max-age=0", "Vary": "Cookie", "X-Content-Type-Options": "nosniff" };
export type GatewayConfig = { mode?: string; baseUrl?: string };
function mode(config: GatewayConfig): DataMode {
  const value = config.mode ?? "demo";
  if (value !== "api" && value !== "demo") throw new CastleError("Set CASTLE_DATA_MODE to demo or api.", "SETUP_ERROR", 503);
  return value;
}
function backendAddress(config: GatewayConfig, path: "workspace" | "commands") {
  const value = config.baseUrl;
  if (!value) throw new CastleError("API mode requires CASTLE_API_BASE_URL in the server environment.", "SETUP_ERROR", 503);
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || !(url.protocol === "https:" || (local && url.protocol === "http:"))) throw new Error();
    url.pathname = url.pathname.replace(/\/$/, "") + "/" + path;
    return url;
  } catch {
    throw new CastleError("Configure CASTLE_API_BASE_URL with an HTTPS API address or a local HTTP development address.", "SETUP_ERROR", 503);
  }
}

async function upstream(request: NextRequest, url: URL, command?: Command) {
  const session = request.cookies.get("__Host-castle_session");
  if (!session?.value) throw new CastleError("Sign in through your organization's session provider to open Castle.", "UNAUTHENTICATED", 401);
  const response = await fetch(url, {
    method: command ? "POST" : "GET", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(12000),
    headers: {
      "Accept": "application/json",
      "Cookie": "__Host-castle_session=" + encodeURIComponent(session.value),
      ...(command ? { "Content-Type": "application/json" } : {}),
    },
    body: command ? JSON.stringify(command) : undefined,
  }).catch(() => { throw new CastleError("The configured Castle API is unavailable.", "UPSTREAM_UNAVAILABLE", 502); });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = errorEnvelope.safeParse(value);
    throw new CastleError(error.success ? error.data.error.message : "The Castle API rejected the request.",
      error.success ? error.data.error.code : "UPSTREAM_ERROR", response.status);
  }
  const parsed = workspaceSchema.safeParse(value);
  if (!parsed.success) throw new CastleError("The Castle API returned an invalid workspace response.", "INVALID_RESPONSE", 502);
  return parsed.data;
}

function failure(error: unknown) {
  const issue = error instanceof CastleError ? error
    : error instanceof ZodError ? new CastleError(error.issues[0]?.message ?? "Invalid command.", "VALIDATION_ERROR")
    : new CastleError("The workspace request could not be completed.", "INTERNAL_ERROR", 500);
  return NextResponse.json({ error: { code: issue.code, message: issue.message } }, { status: issue.status, headers });
}

export async function readWorkspace(request: NextRequest, config: GatewayConfig) {
  try {
    const selected = mode(config);
    const workspace = selected === "demo" ? createSeed() : await upstream(request, backendAddress(config, "workspace"));
    return NextResponse.json({ mode: selected, workspace }, { headers });
  } catch (error) { return failure(error); }
}

export async function postCommand(request: NextRequest, config: GatewayConfig) {
  try {
    if (mode(config) !== "api") throw new CastleError("Demo changes are saved in this browser.", "DEMO_ONLY", 409);
    const url = backendAddress(config, "commands");
    if (request.headers.get("origin") !== request.nextUrl.origin || request.headers.get("x-castle-request") !== "workspace") {
      throw new CastleError("The request did not pass the same-origin check.", "CSRF_REJECTED", 403);
    }
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new CastleError("Send a JSON workspace command.", "INVALID_CONTENT_TYPE", 415);
    }
    const command = commandSchema.parse(await request.json().catch(() => { throw new CastleError("The request contains invalid JSON.", "INVALID_JSON"); }));
    if ("demoActorId" in command) throw new CastleError("An API command cannot select its acting user.", "INVALID_ACTOR");
    const workspace = await upstream(request, url, command);
    return NextResponse.json({ mode: "api", workspace }, { headers });
  } catch (error) { return failure(error); }
}
