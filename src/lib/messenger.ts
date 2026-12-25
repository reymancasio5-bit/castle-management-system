import { z } from "zod";
import type { CallInfo } from "./calls";

export const chatFileCount = 5;
export const chatFileBytes = 4 * 1024 * 1024;
export const chatBodyLimit = 6000;
export const chatGroupLimit = 50;
export const pageSize = 40;

const conversationId = z.uuid();
const employeeId = z.string().min(1).max(120);
const messageId = z.string().regex(/^[1-9]\d{0,18}$/).refine(id => id.length < 19 || id <= "9223372036854775807");
const body = z.string().trim().max(chatBodyLimit);
export const chatCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("sync"), conversationId: conversationId.optional(),
    version: z.string().max(120).optional(), readThrough: messageId.optional() }),
  z.strictObject({ type: z.literal("start"), memberIds: z.array(employeeId).min(1).max(chatGroupLimit - 1),
    name: z.string().trim().min(1).max(80).optional() }),
  z.strictObject({ type: z.literal("history"), conversationId, before: messageId.optional(), archived: z.boolean().optional(),
    search: z.string().trim().min(1).max(120).optional() }),
  z.strictObject({ type: z.literal("send"), conversationId, body, nonce: z.uuid(), replyTo: messageId.optional() }),
  z.strictObject({ type: z.literal("typing"), conversationId }),
  z.strictObject({ type: z.literal("edit"), conversationId, messageId, body: body.min(1) }),
  z.strictObject({ type: z.literal("delete"), conversationId, messageId }),
  z.strictObject({ type: z.literal("deleteForMe"), conversationId, messageId }),
  z.strictObject({ type: z.literal("archiveMessage"), conversationId, messageId, archived: z.boolean() }),
  z.strictObject({ type: z.literal("deleteChat"), conversationId, through: messageId.nullable() }),
  z.strictObject({ type: z.literal("react"), conversationId, messageId,
    emoji: z.string().max(32).regex(/^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F\u200D]+$/u) }),
  z.strictObject({ type: z.literal("preferences"), conversationId, pinned: z.boolean().optional(),
    muted: z.boolean().optional(), archived: z.boolean().optional() }),
]);
export type ChatCommand = z.infer<typeof chatCommand>;
export type ChatContact = {
  id: string; name: string; initials: string; color: string; team: string; lastActive: string | null;
};
export type ChatFile = { id: string; name: string; size: number; mime: string };
export type ChatMessage = {
  id: string; conversationId: string; senderId: string; body: string; createdAt: string;
  editedAt: string | null; deleted: boolean; files: ChatFile[];
  reactions: { emoji: string; memberIds: string[] }[];
  reply: { id: string; senderId: string; body: string; deleted: boolean } | null;
};
export type Conversation = {
  unavailableName?: string | null;
  meeting?: CallInfo | null;
  id: string; name: string | null; memberIds: string[]; pinned: boolean; muted: boolean;
  archived: boolean; archivedCount: number; hidden: boolean; lastMessageId: string | null;
  unread: number; typing: string[]; readThrough: Record<string, string>; version: string;
  latest: { id: string; senderId: string; body: string; createdAt: string } | null;
};
export type ChatPage = { messages: ChatMessage[]; hasMore: boolean };
export type ChatSync = {
  viewerId: string; contacts: ChatContact[]; conversations: Conversation[];
  incoming: CallInfo | null; meetings?: CallInfo[]; page?: ChatPage;
};
