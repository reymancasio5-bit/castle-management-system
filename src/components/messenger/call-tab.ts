import { z } from "zod";
import { chatGroupLimit } from "@/lib/messenger";
import { chatRequest } from "./client";

const key = "castle.pending-call";
const destination = z.union([
  z.object({ conversationId: z.null(), answerId: z.uuid() }),
  z.object({ conversationId: z.uuid(), answerId: z.uuid().optional() }),
  z.object({ name: z.string().trim().min(1).max(80), memberIds: z.array(z.string().min(1)).min(2).max(chatGroupLimit - 1) }),
]);
const pendingCall = z.object({
  destination, video: z.boolean(), viewerId: z.string().min(1), issuedAt: z.number(), launchId: z.uuid(),
});
export type Destination = z.infer<typeof destination>;
export const blockedMessage = "Allow pop-ups for Castle, then try again to open your call in a new tab.";

export function callChannel(viewerId: string) {
  return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("castle-calls-" + viewerId);
}

// Open during the click, before any requests. Only the new tab gets this
// one-time instruction. No call identifiers or participant names in the URL.
export function openCallTab(viewerId: string, destination: Destination, video: boolean) {
  const tab = window.open("about:blank", "_blank");
  if (!tab) return null;
  try {
    const launchId = crypto.randomUUID();
    tab.opener = null;
    tab.sessionStorage.setItem(key, JSON.stringify({ viewerId, destination, video, launchId, issuedAt: Date.now() }));
    tab.location.replace("/call");
    return { tab, launchId };
  } catch {
    tab.close();
    return null;
  }
}

export function takeCall() {
  const raw = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  const result = pendingCall.safeParse(JSON.parse(raw ?? "null"));
  if (result.success && Math.abs(Date.now() - result.data.issuedAt) < 60_000) return result.data;
}

// Resolve membership, call type and the invitation again under this tab's
// authenticated session before asking for devices or placing a call.
export async function resolveCall({ viewerId, destination, video }: z.infer<typeof pendingCall>, signal: AbortSignal) {
  const sync = await chatRequest({ type: "sync" }, [], signal);
  if (sync.viewerId !== viewerId) throw new Error("Your account changed. Start the call again from Messages.");
  if ("memberIds" in destination) {
    return { target: destination, video, groupName: destination.name, answering: undefined };
  }
  const { conversationId, answerId } = destination;
  const chat = sync.conversations.find(item => item.id === conversationId);
  if (conversationId && !chat?.memberIds.includes(viewerId)) throw new Error("This conversation is no longer available.");
  const invitation = chat?.meeting ?? sync.meetings?.find(room => room.id === answerId) ?? sync.incoming;
  if (answerId) {
    if (invitation?.id !== answerId || invitation.conversationId !== conversationId) {
      throw new Error("This call is no longer available.");
    }
    return { target: conversationId, video: invitation.video, groupName: invitation.groupName, answering: invitation };
  }
  return { target: conversationId, video, groupName: chat?.name ?? undefined, answering: undefined };
}
