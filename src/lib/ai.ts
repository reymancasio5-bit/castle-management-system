import { z } from "zod";
import { fileReference } from "./listing-files";

const turn = z.strictObject({
  role: z.enum(["user", "assistant"]),
  text: z.string().trim().min(1).max(2400),
});
export const aiRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("chat"), message: z.string().trim().min(1).max(2000),
    history: z.array(turn).max(6).default([]),
  }),
  z.strictObject({
    type: z.literal("listing"), id: z.string().min(1).max(120), version: z.number().int().positive(),
  }),
  fileReference.extend({ type: z.literal("attachment") }),
]);
export type AiRequest = z.infer<typeof aiRequest>;
export type ChatTurn = z.infer<typeof turn>;
export const aiResponse = z.strictObject({ text: z.string().trim().min(1).max(2400) });

export function attachmentFormat(name: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  switch (extension) {
    case "txt": case "md": case "csv": case "tsv": case "srt": case "vtt": case "json": case "log":
      return "text";
    case "jpg": return "jpeg";
    case "jpeg": case "png": case "webp": case "pdf": case "docx": case "pptx":
      return extension;
  }
}

export function attachmentAnalysisIssue(file: { name: string; size: number }) {
  const format = attachmentFormat(file.name);
  if (!format) return "AI cannot analyze this file type.";
  if (format === "text" && file.size > 256 * 1024) {
    return "Split this text into files of 256 KiB or less for AI analysis.";
  }
}
