import {
  CastleError, commandSchema, errorEnvelope, workspaceEnvelope,
  type CastleApi, type Command, type DataMode, type Workspace,
} from "./domain";
import { MockCastleApi } from "./mock-api";

async function request(path: "/api/workspace" | "/api/commands", command?: Command) {
  let response: Response;
  try {
    response = await fetch(path, {
      method: command ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
      headers: command ? { "Content-Type": "application/json", "X-Castle-Request": "workspace" } : undefined,
      body: command ? JSON.stringify(commandSchema.parse(command)) : undefined,
    });
  } catch {
    throw new CastleError("Castle could not reach the workspace. Check your connection and retry.", "UNREACHABLE", 503);
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = errorEnvelope.safeParse(data);
    throw new CastleError(failure.success ? failure.data.error.message : "The workspace request failed.",
      failure.success ? failure.data.error.code : "REQUEST_FAILED", response.status);
  }
  const result = workspaceEnvelope.safeParse(data);
  if (!result.success) throw new CastleError("The workspace returned an unexpected response.", "INVALID_RESPONSE", 502);
  return result.data;
}

export class HttpCastleApi implements CastleApi {
  async getWorkspace() { return (await request("/api/workspace")).workspace; }
  async execute(command: Command) { return (await request("/api/commands", command)).workspace; }
}

class BrowserCastleApi implements CastleApi {
  private mode: DataMode | undefined;
  private demo?: MockCastleApi;
  private demoActor?: string;
  private http = new HttpCastleApi();
  getMode(): DataMode { return this.mode ?? "demo"; }
  setDemoActor(id: string) {
    this.demoActor = id;
    this.demo?.setActor(id);
  }
  async getWorkspace(): Promise<Workspace> {
    if (this.demo) return this.demo.getWorkspace();
    const response = await request("/api/workspace");
    this.mode = response.mode;
    if (response.mode === "api") return response.workspace;
    let storage: Storage | undefined;
    try { storage = typeof window === "undefined" ? undefined : window.localStorage; }
    catch { /* Sandboxed previews use in-memory synthetic data. */ }
    this.demo = new MockCastleApi(response.workspace, storage);
    if (this.demoActor) this.demo.setActor(this.demoActor);
    return this.demo.getWorkspace();
  }
  async execute(command: Command): Promise<Workspace> {
    if (!this.mode) await this.getWorkspace();
    return (this.demo ?? this.http).execute(command);
  }
}
export const castleApi = new BrowserCastleApi();
export { MockCastleApi };
