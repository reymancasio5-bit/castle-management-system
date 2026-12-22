import { z } from "zod";
import { CastleError } from "./domain";
import type { ListingEvent, TeamMember } from "./onboarding";

// Reserve space for multipart fields and listing data on the same request.
export const listingUploadBytes = 4 * 1024 * 1024;
export const listingUploadCount = 20;
const name = z.string().trim().min(1).max(255)
  .regex(/^[^/\\\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u)
  .refine(value => value !== "." && value !== "..");

export const listingFileSchema = z.strictObject({
  id: z.uuid(), name, size: z.number().int().positive().max(listingUploadBytes),
  actorId: z.string().min(1).max(120), actorName: z.string().max(180), createdAt: z.iso.datetime(),
});
export type ListingFile = z.infer<typeof listingFileSchema>;
const id = z.string().trim().min(1).max(120);
export const fileReference = z.strictObject({ id, fileId: z.uuid() });
export const attachRequest = z.strictObject({ type: z.literal("attach"), id });
export type FileMutation = z.infer<typeof attachRequest> | ({ type: "removeFile" } & z.infer<typeof fileReference>);

export function validateListingFiles(files: File[]) {
  if (!files.length || files.length > listingUploadCount) {
    throw new CastleError("Choose between 1 and 20 files per upload.", "INVALID_UPLOAD");
  }
  if (files.reduce((sum, file) => sum + file.size, 0) > listingUploadBytes) {
    throw new CastleError("Choose files totaling 4 MiB or less per upload.", "TOO_LARGE", 413);
  }
  for (const file of files) {
    if (!file.size) throw new CastleError("Empty files cannot be attached.", "EMPTY_FILE");
    if (!name.safeParse(file.name).success) {
      throw new CastleError("Choose a valid file name of up to 255 characters without slashes.", "INVALID_FILENAME");
    }
  }
}

export function listingFile(file: File, actor: TeamMember): ListingFile {
  return {
    id: crypto.randomUUID(), name: file.name.trim(), size: file.size, createdAt: new Date().toISOString(),
    actorId: actor.id, actorName: actor.name,
  };
}

export function fileEvent(action: FileMutation["type"], files: ListingFile[], actor: TeamMember): ListingEvent {
  const description = files.length === 1 ? files[0].name : files.length + " files";
  return {
    id: crypto.randomUUID(), kind: "Activity", actorId: actor.id, actorName: actor.name,
    createdAt: new Date().toISOString(), text: (action === "attach" ? "Attached " : "Removed ") + description,
  };
}
