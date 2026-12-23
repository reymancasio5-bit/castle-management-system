import { CastleError, errorEnvelope } from "@/lib/domain";
import { chatCommand, type ChatCommand, type ChatContact, type ChatMessage, type ChatPage, type ChatSync, type Conversation } from "@/lib/messenger";

type Reply<C extends ChatCommand> =
  C["type"] extends "sync" ? ChatSync :
  C["type"] extends "history" ? ChatPage :
  C["type"] extends "start" ? { conversationId: string } :
  C["type"] extends "send" ? { message: ChatMessage } : { ok: true };

export async function chatRequest<C extends ChatCommand>(command: C, files: File[] = [], signal?: AbortSignal): Promise<Reply<C>> {
  const data = chatCommand.safeParse(command);
  if (!data.success) throw new Error(data.error.issues[0].message);
  const headers = new Headers({ "X-Castle-Request": "workspace" });
  let body: string | FormData = JSON.stringify(data.data);
  if (files.length) {
    const form = new FormData();
    form.set("command", body);
    files.forEach(file => form.append("files", file));
    body = form;
  } else headers.set("Content-Type", "application/json");
  const response = await fetch("/api/messenger", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", headers, body, signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = errorEnvelope.safeParse(result).data?.error;
    if (response.status === 401) window.location.reload();
    throw new CastleError(error?.message ?? "Messages are temporarily unavailable.", error?.code ?? "CHAT_ERROR", response.status);
  }
  return result;
}

export function peer(chat: Conversation, contacts: ChatContact[], viewerId: string) {
  return chat.name ? undefined : contacts.find(person => person.id !== viewerId && chat.memberIds.includes(person.id));
}

export function chatName(chat: Conversation, contacts: ChatContact[], viewerId: string) {
  return chat.name || chat.unavailableName || peer(chat, contacts, viewerId)?.name || "Castle member";
}

export function isOnline(person?: ChatContact) {
  return !!person?.lastActive && Date.now() - Date.parse(person.lastActive) < 45_000;
}

export function day(date: string) {
  const value = new Date(date);
  const today = new Date();
  if (today.toDateString() === value.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (today.toDateString() === value.toDateString()) return "Yesterday";
  return value.toLocaleDateString(undefined, { month: "short", day: "numeric",
    year: value.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

export function shortTime(date: string) {
  const label = day(date);
  return label === "Today" ? new Date(date).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : label;
}

export function typingText(chat: Conversation, contacts: ChatContact[]) {
  const names = contacts.filter(c => chat.typing.includes(c.id)).map(c => c.name.split(" ")[0]);
  return names.length > 1 ? names.slice(0, 2).join(" and ") + " are typing…" :
    names.length ? names[0] + " is typing…" : "";
}
