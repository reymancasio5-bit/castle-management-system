import { CastleError, commandSchema, workspaceSchema, type CastleApi, type Command, type Workspace } from "./domain";
import { acceptVerifiedInvitation, applyChange, setViewer } from "./workspace-commands";
import { visibleStandaloneBoards } from "./board-import";
import { installBoardAutomations } from "./board-automations";
import { browserFiles } from "./browser-files";
import { mayUnlinkFiles, unlinkedFiles } from "./file-links";
import { checkListingCount, hasWorkAction } from "./member-access";
import { isActiveMember } from "./teams";
import { scopedWorkspace } from "./workspace";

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
  private snapshot(next: Workspace) {
    const viewer = next.employees.find(p => p.id === this.actorId);
    if (!viewer) throw new CastleError("Demo viewer could not be found.", "NOT_FOUND", 404);
    if (!isActiveMember(viewer)) throw new CastleError("This account is inactive. Contact your administrator.", "FORBIDDEN", 403);
    setViewer(next, viewer);
    installBoardAutomations(next);
    if (viewer.role !== "Administrator" && viewer.pageAccess) {
      const visible = scopedWorkspace(next, viewer.id);
      // The synthetic demo uses its roster for role switching and its CRM directory.
      // Keep this separate from the authenticated server's scoped employee directory.
      visible.employees = next.employees;
      return visible;
    }
    const standalone = visibleStandaloneBoards(next, viewer);
    if (standalone?.length) next.boards.standalone = standalone;
    else delete next.boards.standalone;
    return next;
  }
  async getWorkspace(): Promise<Workspace> {
    return this.snapshot(this.readLatest());
  }
  async execute(command: Command): Promise<Workspace> {
    const update = async () => {
      const previous = this.readLatest();
      const next = applyCommand(previous, command, this.actorId);
      const save = () => this.storage?.setItem(storageKey, JSON.stringify(next));
      if (hasWorkAction(command) || command.type === "deleteMember") {
        const crm = await import("./onboarding-demo");
        const updateListings = () => {
          if (command.type !== "deleteMember") checkListingCount(command, crm.demoListingCount(previous, command.employeeId));
          save();
          try {
            if (command.type === "deleteMember") {
              crm.demoDeleteMemberListings(previous, command.employeeId, next.viewerId);
            } else if (command.toId) {
              const person = (id: string) => previous.employees.find(p => p.id === id)!;
              crm.demoTransferListings(previous, person(command.employeeId), person(command.toId), person(this.actorId));
            }
          } catch (error) {
            this.storage?.setItem(storageKey, JSON.stringify(previous));
            throw error;
          }
        };
        if (typeof window !== "undefined" && navigator.locks) await navigator.locks.request(crm.storageKey, updateListings);
        else updateListings();
      } else save();
      this.state = next;
      this.actorId = next.viewerId;
      // Remove orphaned bytes only after the browser has saved the deletion.
      // Storage cleanup is best-effort and cannot undo an already saved edit.
      if (mayUnlinkFiles(command) && typeof indexedDB !== "undefined") {
        const removed = unlinkedFiles(previous, next);
        if (removed.length) {
          await browserFiles("readwrite", store => removed.map(key => store.delete(key))[0]).catch(() => {});
        }
      }
      return this.snapshot(structuredClone(next));
    };
    return typeof window !== "undefined" && navigator.locks
      ? navigator.locks.request(storageKey, update)
      : update();
  }
}
