import { CastleError, commandSchema, workspaceSchema, type CastleApi, type Command, type Workspace } from "./domain";
import { acceptVerifiedInvitation, applyChange, setViewer } from "./workspace-commands";
import { browserFiles } from "./browser-files";
import { unlinkedFiles } from "./file-links";

export function applyCommand(previous: Workspace, value: Command, actorId = previous.viewerId): Workspace {
  const command = commandSchema.parse(value);
  if (command.type === "acceptInvitation") return acceptVerifiedInvitation(previous, command.invitationId);
  const selected = ("demoActorId" in command && command.demoActorId) || actorId;
  return applyChange(previous, selected, command, "demo");
}

const storageKey = "castle.synthetic-workspace.v2";
type DemoStorage = Pick<Storage, "getItem" | "setItem">;

export class MockCastleApi implements CastleApi {
  private state: Workspace;
  private actorId: string;
  constructor(seed: Workspace, private readonly storage?: DemoStorage) {
    this.state = structuredClone(seed);
    this.actorId = seed.viewerId;
  }
  setActor(id: string) {
    this.actorId = id;
  }
  private readLatest() {
    const saved = this.storage?.getItem(storageKey);
    if (saved) {
      try { this.state = workspaceSchema.parse(JSON.parse(saved)); }
      catch { throw new CastleError("Saved demo data is unreadable. Clear this site's Castle demo storage to start fresh.", "DEMO_STORAGE_ERROR"); }
    }
    return structuredClone(this.state);
  }
  async getWorkspace(): Promise<Workspace> {
    const next = this.readLatest();
    const viewer = next.employees.find(p => p.id === this.actorId);
    if (!viewer) throw new CastleError("Demo viewer could not be found.", "NOT_FOUND", 404);
    setViewer(next, viewer);
    return next;
  }
  async execute(command: Command): Promise<Workspace> {
    const update = async () => {
      const previous = this.readLatest();
      const next = applyCommand(previous, command, this.actorId);
      this.storage?.setItem(storageKey, JSON.stringify(next));
      this.state = next;
      this.actorId = next.viewerId;
      // Remove orphaned bytes only after the browser has saved the deletion.
      // Storage cleanup is best-effort and cannot undo an already saved edit.
      if ((command.type === "deleteTasks" || command.type === "deleteProjects") && typeof indexedDB !== "undefined") {
        const removed = unlinkedFiles(previous, next);
        if (removed.length) {
          await browserFiles("readwrite", store => removed.map(key => store.delete(key))[0]).catch(() => {});
        }
      }
      return structuredClone(next);
    };
    return typeof window !== "undefined" && navigator.locks
      ? navigator.locks.request(storageKey, update)
      : update();
  }
}
