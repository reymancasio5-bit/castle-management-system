import { z } from "zod";

export type RecordingNotice = {
  id: string;
  owner: boolean;
  participants: string[];
};
export type RecordingStatus = "staged" | "pending" | "emailed" | "empty" | "partial" | "failed" | "unavailable";

const call = { callId: z.uuid(), tab: z.uuid() };
export const recordingCommand = z.union([
  z.strictObject({ ...call, type: z.literal("request") }),
  z.strictObject({ ...call, type: z.enum(["stop", "finish", "retry"]), id: z.uuid() }),
]);
export type RecordingCommand = z.infer<typeof recordingCommand>;
export const recordingUpload = z.strictObject({
  ...call, id: z.uuid(), part: z.number().int().positive().max(10000),
});
export const recordingBytes = 10 * 1024 * 1024;
