"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCastle } from "@/components/castle-context";
import { browserFiles } from "./browser-files";
import { CastleError, commandSchema, workspaceEnvelope, type Attachment, type BoardName, type Command } from "./domain";
import { downloadBlob, requestFile } from "./file-transfer";

type Update = Extract<Command, { type: "postUpdate" }>;
type Target = Update | { type: "board"; board: BoardName; rowId: string; columnId: string };
type SaveLocal = (files: Attachment[]) => void | Promise<void>;

async function saveBrowserFiles(files: File[], saveLocal: SaveLocal) {
  const createdAt = new Date().toISOString();
  const added = files.map(file => ({
    id: crypto.randomUUID(), name: file.name, createdAt, downloadable: true,
    size: file.size.toLocaleString("en-US") + (file.size === 1 ? " byte" : " bytes"),
  }));
  try {
    await browserFiles("readwrite", store => added.map((item, i) => store.add(files[i], item.id))[0]);
  } catch {
    throw new CastleError("Could not save these files. Check your browser’s available storage.");
  }
  try {
    await saveLocal(added);
  } catch (error) {
    // A failed demo command must not leave a batch of unattached bytes behind.
    await browserFiles("readwrite", store => added.map(item => store.delete(item.id))[0]).catch(() => {});
    throw error;
  }
}

async function saveServerFiles({ target, files }: { target: Target; files: File[] }) {
  const data = new FormData();
  if (target.type === "board") {
    data.set("board", target.board);
    data.set("rowId", target.rowId);
    data.set("columnId", target.columnId);
  } else {
    data.set("command", JSON.stringify(target));
  }
  for (const file of files) data.append("files", file);
  const response = await requestFile(target.type === "board" ? "/api/board-files" : "/api/update-files", data);
  const result = workspaceEnvelope.safeParse(await response.json());
  if (!result.success || result.data.mode !== "api" || !result.data.localAuth) {
    throw new CastleError("Reload the board to check whether the files were saved.");
  }
  return result.data.workspace;
}

export function useFileTransfer() {
  const { localAuth } = useCastle();
  const client = useQueryClient();
  const save = useMutation({
    scope: { id: "castle-writes" }, retry: false, gcTime: 0,
    mutationFn: saveServerFiles,
    onSuccess: async workspace => {
      await client.cancelQueries({ queryKey: ["workspace"] });
      client.setQueryData(["workspace"], workspace);
    },
  });

  async function upload(target: Target, files: File[], saveLocal: SaveLocal) {
    if (!files.length) return;
    if (localAuth || target.type === "postUpdate") {
      if (files.length > 20 || files.reduce((bytes, file) => bytes + file.size, 0) > 10 * 1024 * 1024) {
        throw new CastleError("Choose up to 20 files totaling 10 MiB or less.");
      }
      if (files.some(file => !file.name.trim() || file.name.length > 255)) {
        throw new CastleError("Use file names between 1 and 255 characters long.");
      }
    }
    if (!localAuth) return saveBrowserFiles(files, saveLocal);
    try { await save.mutateAsync({ target, files }); }
    catch (err) {
      if (err instanceof CastleError) throw err;
      throw new CastleError("Reload the board to check whether the files were saved.");
    } finally { save.reset(); }
  }

  async function download({ id, name }: Pick<Attachment, "id" | "name">) {
    try {
      const file: unknown = localAuth
        ? await (await requestFile("/api/board-files?key=" + encodeURIComponent(id))).blob()
        : await browserFiles("readonly", store => store.get(id));
      if (!(file instanceof Blob)) throw new CastleError("This file isn’t available in this browser.");
      downloadBlob(file, name);
    } catch (err) {
      if (err instanceof CastleError) throw err;
      throw new CastleError("Could not open this file.");
    }
  }
  return { upload, download };
}

function legacyCommand({ board, rowId, parentId, body }: Update): Command {
  if (board === "tasks") return { type: "commentTask", taskId: rowId, body };
  if (parentId) return { type: "replyThread", threadId: parentId, body };
  const title = Array.from(body.trim().split("\n")[0]).slice(0, 80).join("");
  return { type: "createThread", projectId: rowId, title, body };
}

export function useUpdateFiles() {
  const { mode, localAuth, mutate } = useCastle();
  const transfer = useFileTransfer();
  async function post(update: Update, files: File[]) {
    const parsed = commandSchema.safeParse(update);
    if (!parsed.success) throw new CastleError(parsed.error.issues[0].message);
    const command = parsed.data;
    if (command.type !== "postUpdate" || "demoFiles" in command) throw new CastleError("Choose an update to post.");
    try {
      if (mode === "api" && !localAuth) {
        if (files.length) throw new CastleError("This workspace does not support file uploads on updates.");
        await mutate(command.board === "standalone" ? command : legacyCommand(command));
      } else if (!files.length) {
        await mutate(command);
      } else {
        await transfer.upload(command, files, demoFiles => mutate({ ...command, demoFiles }));
      }
    } catch (err) {
      if (err instanceof CastleError) throw err;
      throw new CastleError("Castle could not save this update. Reload the board before trying again.");
    }
  }
  async function download(file: Attachment) {
    if (!file.downloadable) throw new CastleError("This attachment only includes a file name.");
    return transfer.download(file);
  }
  return { post, download };
}
