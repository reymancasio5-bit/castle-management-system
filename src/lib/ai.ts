import { z } from "zod";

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
]);
export type AiRequest = z.infer<typeof aiRequest>;
export type ChatTurn = z.infer<typeof turn>;
export const aiResponse = z.strictObject({ text: z.string().trim().min(1).max(2400) });
