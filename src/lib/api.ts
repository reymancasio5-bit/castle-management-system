import {
  CastleError, commandSchema, errorEnvelope, workspaceEnvelope,
  type AccessQuery, type CastleApi, type Command, type DataMode, type Workspace,
} from "./domain";
import { MockCastleApi } from "./mock-api";
import type { ListingRequest } from "./onboarding";
import type { AlertAction } from "./listing-alert-reads";
import type { AiRequest } from "./ai";
import type { N8nCommand } from "./n8n";

type AuthRequest =
  | { type: "setup"; name: string; code: string; email: string; password: string }
  | { type: "login"; email: string; password: string }
  | { type: "changePassword"; password: string }
  | { type: "join"; token: string; email: string; password: string }
  | { type: "logout" };

type AuthAction = AuthRequest | { type: "invitationLink"; invitationId: string }
  | { type: "forgotPassword"; email: string }
  | { type: "setMemberPassword"; employeeId: string; revision: number; password: string };
type RequestBody = Command | AuthAction | ListingRequest | AccessQuery | AlertAction | AiRequest | N8nCommand;

export async function requestJson(path: "/api/workspace" | "/api/commands" | "/api/auth" | "/api/onboarding" | "/api/notifications/status" | "/api/notifications/onboarding" | "/api/access" | "/api/ai" | "/api/integrations/n8n", body?: RequestBody, signal?: AbortSignal) {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
      headers: body ? { "Content-Type": "application/json", "X-Castle-Request": "workspace" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    signal?.throwIfAborted();
    throw new CastleError("Castle could not reach the workspace. Check your connection and retry.", "UNREACHABLE", 503);
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = errorEnvelope.safeParse(data);
    const needsSession = path === "/api/commands" || path === "/api/onboarding" || path === "/api/access" || path === "/api/ai" || path === "/api/integrations/n8n" ||
      body?.type === "invitationLink" || body?.type === "setMemberPassword" || body?.type === "changePassword";
    if (needsSession && response.status === 401 && failure.data?.error.code === "SIGN_IN_REQUIRED" && typeof window !== "undefined") {
      window.location.reload();
    }
    throw new CastleError(failure.success ? failure.data.error.message : "The workspace request failed.",
      failure.success ? failure.data.error.code : "REQUEST_FAILED", response.status);
  }
  return data;
}

async function confirmAuth(action: Exclude<AuthAction, { type: "invitationLink" }>) {
  const result = await requestJson("/api/auth", action);
  if (!result || typeof result !== "object" || !("ok" in result) || result.ok !== true) {
    throw new CastleError("Castle could not confirm your request.", "INVALID_RESPONSE", 502);
  }
}

export function setMemberPassword(employeeId: string, revision: number, password: string) {
  return confirmAuth({ type: "setMemberPassword", employeeId, revision, password });
}

export function forgotPassword(email: string) {
  return confirmAuth({ type: "forgotPassword", email });
}

export async function changeSession(action: AuthRequest) {
  await confirmAuth(action);
  // Remove single-use tokens and drop any previous account's in-memory workspace.
  if (action.type !== "login" && action.type !== "changePassword") window.history.replaceState(null, "", window.location.pathname);
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("castle-session");
    channel.postMessage("changed");
    channel.close();
  }
  window.location.reload();
}

export async function invitationLink(invitationId: string) {
  const result = await requestJson("/api/auth", { type: "invitationLink", invitationId });
  if (!result || typeof result !== "object" || !("token" in result) || typeof result.token !== "string" || !result.token) {
    throw new CastleError("Castle could not create an invitation link.", "INVALID_RESPONSE", 502);
  }
  return window.location.origin + "/#join/" + encodeURIComponent(result.token);
}

async function request(path: "/api/workspace" | "/api/commands", command?: Command) {
  const result = workspaceEnvelope.safeParse(await requestJson(path, command ? commandSchema.parse(command) : undefined));
  if (!result.success) throw new CastleError("The workspace returned an unexpected response.", "INVALID_RESPONSE", 502);
  return result.data;
}

export class HttpCastleApi implements CastleApi {
  async getWorkspace() { return (await request("/api/workspace")).workspace; }
  async execute(command: Command) { return (await request("/api/commands", command)).workspace; }
}

class BrowserCastleApi implements CastleApi {
  private mode: DataMode | undefined;
  private localAuth = false;
  private demo?: MockCastleApi;
  private demoActor?: string;
  private invitedSession = false;
  canPreviewRoles() { return this.mode === "demo" && !this.invitedSession; }
  private http = new HttpCastleApi();
  getMode(): DataMode { return this.mode ?? "demo"; }
  hasLocalAuth() { return this.localAuth; }
  setDemoActor(id: string) {
    this.demoActor = id;
    this.demo?.setActor(id);
  }
  async getWorkspace(): Promise<Workspace> {
    if (this.demo) return this.demo.getWorkspace();
    const response = await request("/api/workspace");
    this.mode = response.mode;
    this.localAuth = response.mode === "api" && response.localAuth === true;
    if (response.mode === "api") return response.workspace;
    let storage: Storage | undefined;
    try { storage = typeof window === "undefined" ? undefined : window.localStorage; }
    catch { /* Sandboxed previews use in-memory synthetic data. */ }
    this.demo = new MockCastleApi(response.workspace, storage);
    try {
      const member = window.sessionStorage.getItem("castle.invited-member.v2");
      if (member && (await this.demo.getWorkspace()).employees.some(e => e.id === member)) {
        this.demoActor = member;
        this.invitedSession = true;
      }
    } catch { /* Session storage can be unavailable in embedded previews. */ }
    if (this.demoActor) this.demo.setActor(this.demoActor);
    return this.demo.getWorkspace();
  }
  async execute(command: Command): Promise<Workspace> {
    if (!this.mode) await this.getWorkspace();
    const next = await (this.demo ?? this.http).execute(command);
    if (this.demo && command.type === "acceptInvitation") {
      this.invitedSession = true;
      try { window.sessionStorage.setItem("castle.invited-member.v2", next.viewerId); } catch {}
    }
    return next;
  }
}
export const castleApi = new BrowserCastleApi();
export { MockCastleApi };
