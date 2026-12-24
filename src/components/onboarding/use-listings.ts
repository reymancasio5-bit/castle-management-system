"use client";

import { useEffect } from "react";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { requestJson } from "@/lib/api";
import { CastleError } from "@/lib/domain";
import { downloadBlob, requestFile } from "@/lib/file-transfer";
import { validateListingFiles, type FileMutation, type ListingFile } from "@/lib/listing-files";
import {
  detailSchema, listingInput, listingUpdateSchema, listingRequest, resultsSchema,
  type Detail, type Listing, type ListingBatch, type ListingQuery, type ListingRequest, type ListingWrite, type Stage,
} from "@/lib/onboarding";
import { useCastle } from "../castle-context";
import { analysisKey, removeAnalysis } from "./analysis-cache";

const filesUrl = "/api/onboarding/files";
type Write = ListingWrite | FileMutation;

export function useListings(filters: ListingQuery, id?: string) {
  const { employee, mode, notify } = useCastle();
  const cache = useQueryClient();
  const scope = ["onboarding", mode, employee.id];
  const detailKey = [...scope, "detail", id];
  function handleAccessError(error: unknown): never {
    if (error instanceof CastleError && (error.status === 403 || error.status === 401)) {
      cache.removeQueries({ queryKey: scope, type: "inactive" });
      void cache.invalidateQueries({ queryKey: ["workspace"] });
    }
    throw error;
  }
  async function request(value: ListingRequest | FileMutation, files: File[] = []) {
    if (files.length || value.type === "attach") validateListingFiles(files);
    if (mode === "demo") {
      return (await import("@/lib/onboarding-demo")).demoRequest(value, files);
    }
    if (value.type === "removeFile") {
      return (await requestFile(filesUrl, { id: value.id, fileId: value.fileId })).json();
    }
    if (files.length) {
      const form = new FormData();
      form.set("command", JSON.stringify(value));
      for (const file of files) form.append("files", file);
      return (await requestFile(filesUrl, form)).json();
    }
    if (value.type === "attach") throw new CastleError("Choose a file to attach.");
    const parsed = listingRequest.safeParse(value);
    if (!parsed.success) throw new CastleError(parsed.error.issues[0].message, "INVALID_INPUT");
    return requestJson("/api/onboarding", parsed.data);
  }
  async function download(file: ListingFile) {
    if (!id) throw new CastleError("Reopen the listing to download files.");
    try {
      const blob = mode === "demo"
        ? await (await import("@/lib/onboarding-demo")).demoListingDownload(id, file.id)
        : await (await requestFile(filesUrl + "?" + new URLSearchParams({ id, fileId: file.id }))).blob();
      if (blob.size !== file.size) throw new CastleError("The download was incomplete. Try again.");
      downloadBlob(blob, file.name);
    } catch (err) { handleAccessError(err); }
  }
  const list = useQuery({
    queryKey: [...scope, "list", filters],
    queryFn: async () => {
      const data = resultsSchema.parse(await request(filters).catch(handleAccessError));
      // Keep the page and view paired with their rows while a new query is pending.
      return { ...data, criteria: filters };
    },
    retry: false, placeholderData: keepPreviousData, refetchInterval: 60_000, gcTime: 60_000,
  });
  const details = useInfiniteQuery({
    queryKey: detailKey, enabled: !!id, retry: false, initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => detailSchema.parse(await request({ type: "detail", id: id!, before: pageParam }).catch(handleAccessError)),
    getNextPageParam: page => page.more ? page.events.at(-1)?.id : undefined, gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const write = useMutation({
    mutationFn: async ({ value, files }: { value: Write; files?: File[]; waitForList?: boolean }) =>
      detailSchema.parse(await request(value, files).catch(handleAccessError)),
    scope: { id: "castle-listings" }, retry: false, gcTime: 0,
    onSuccess: async (detail, { value, files, waitForList }) => {
      const key = [...scope, "detail", detail.listing.id];
      await cache.cancelQueries({ queryKey: key });
      cache.setQueryData<InfiniteData<Detail>>(key, { pages: [detail], pageParams: [undefined] });
      const refresh = cache.invalidateQueries({ queryKey: [...scope, "list"] });
      void cache.invalidateQueries({ queryKey: [...scope, "alerts"] });
      if (waitForList) await refresh;
      if (value.type === "create") notify("Listing created.");
      else if (files?.length) notify(files.length === 1 ? "File attached." : files.length + " files attached.");
      else if (value.type === "removeFile") {
        removeAnalysis(analysisKey(mode, employee.id, value.id, value.fileId));
        notify("File removed.");
      }
      if (value.type === "archive") notify(value.archived ? "Listing archived." : "Listing restored.");
    },
    onError: error => {
      if (error instanceof CastleError && error.code === "STALE_LISTING") {
        void cache.invalidateQueries({ queryKey: scope });
      }
    },
  });
  const batch = useMutation({
    scope: { id: "castle-listings" }, retry: false, gcTime: 0,
    mutationFn: async (command: ListingBatch) => {
      const result = await request(command).catch(handleAccessError);
      if (result?.count !== command.listings.length) {
        throw new CastleError("Could not confirm the change. Refresh listings before trying again.", "INVALID_RESPONSE", 502);
      }
    },
    onSuccess: async (_, { action, listings }) => {
      if (action === "delete") {
        for (const { id } of listings) removeAnalysis(analysisKey(mode, employee.id, id));
      }
      // The drawer closes after success. Do not refetch a deleted listing as it closes.
      cache.removeQueries({ queryKey: [...scope, "list"], type: "inactive" });
      void cache.invalidateQueries({ queryKey: [...scope, "alerts"] });
      await cache.invalidateQueries({ queryKey: [...scope, "list"] });
      const message = { archive: "archived", restore: "restored", delete: "deleted" };
      notify((listings.length === 1 ? "Listing" : listings.length + " listings") + " " + message[action] + ".");
    },
    onError: error => {
      if (error instanceof CastleError && [404, 409].includes(error.status)) {
        void cache.invalidateQueries({ queryKey: scope });
      }
    },
  });
  useEffect(() => {
    if (mode !== "demo") return;
    const refresh = (event: StorageEvent) => {
      if (event.key === "castle.demo-listings.v1") void cache.invalidateQueries({ queryKey: ["onboarding", "demo"] });
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [cache, mode]);
  async function save(value: Write, files?: File[]) {
    try { return await write.mutateAsync({ value, files }); }
    finally { if (files?.length) write.reset(); }
  }
  async function move(item: Listing, stage: Stage) {
    const result = listingUpdateSchema.safeParse({ ...listingInput(item), stage });
    if (!result.success) throw new Error(result.error.issues[0].message);
    await write.mutateAsync({
      value: { type: "update", id: item.id, version: item.version, input: result.data },
      waitForList: true,
    });
    notify("Moved to " + stage + ".");
  }
  return { list, details, save, download, move, batch: batch.mutateAsync };
}
