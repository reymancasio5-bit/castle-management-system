"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CastleError } from "@/lib/domain";
import { pageSize, type ChatMessage, type ChatSync } from "@/lib/messenger";
import { CallProvider } from "./calls";
import { chatRequest } from "./client";

function useChatSession(viewerId: string, full: boolean, selected: string) {
  const [dock, setDock] = useState<string | null>(null);
  const [minimized, minimize] = useState(false);
  const [archiveId, setArchiveId] = useState("");
  const [filter, setFilter] = useState("All");
  const activeId = full ? selected : minimized ? "" : dock ?? "";
  const seen = useRef<{ conversation: string; through: string } | null>(null);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["messenger", viewerId, activeId],
    queryFn: async ({ signal, queryKey }) => {
      const before = client.getQueryData<ChatSync>(queryKey);
      const chat = before?.conversations.find(item => item.id === activeId);
      const through = seen.current?.conversation === activeId ? seen.current.through : undefined;
      const readThrough = through && chat && chat.unread && document.visibilityState === "visible" &&
        BigInt(through) > BigInt(chat.readThrough[viewerId] || 0) ? through : undefined;
      const next = await chatRequest({
        type: "sync", conversationId: activeId || undefined, readThrough,
        version: before?.page ? chat?.version : undefined,
      }, [], signal);
      if (next.viewerId !== viewerId) {
        window.location.reload();
        throw new Error("Your Castle account changed.");
      }
      if (chat && !next.page && next.conversations.some(item => item.id === activeId && item.version === chat.version)) {
        next.page = before?.page;
      }
      return next;
    },
    placeholderData: previous => previous && { ...previous, page: undefined },
    refetchInterval: state => state.state.status === "error" ? 12_000 :
      document.visibilityState !== "visible" ? 10_000 : activeId ? 2000 : full ? 3500 : 6500,
    refetchIntervalInBackground: true,
    gcTime: 0, retry: false,
  });
  const refresh = useCallback(() => client.invalidateQueries({ queryKey: ["messenger", viewerId] }), [client, viewerId]);
  const showSent = useCallback(async (message: ChatMessage) => {
    // Render the confirmed send without waiting for a second trip through the tunnel.
    // Keep the server version so the next sync also picks up any intervening messages.
    const queryKey = ["messenger", viewerId, message.conversationId];
    await client.cancelQueries({ queryKey, exact: true });
    client.setQueryData<ChatSync>(queryKey, current => {
      const page = current?.page;
      if (!current || !page || BigInt(page.messages.at(-1)?.id ?? 0) >= BigInt(message.id)) return current;
      const messages = [...page.messages, message];
      const conversations = current.conversations.map(chat => chat.id === message.conversationId
        ? { ...chat, lastMessageId: message.id } : chat);
      return { ...current, conversations, page: { messages: messages.slice(-pageSize), hasMore: page.hasMore || messages.length > pageSize } };
    });
  }, [client, viewerId]);
  const markVisible = useCallback((conversation: string, through: string) => {
    if (document.visibilityState === "hidden") return;
    if (seen.current?.conversation === conversation && seen.current.through === through) return;
    seen.current = { conversation, through };
    void refresh();
  }, [refresh]);
  const denied = query.error instanceof CastleError && [401, 403, 404].includes(query.error.status);
  const data = denied ? undefined : query.data;
  const contacts = data?.contacts ?? [];
  const conversations = data?.conversations.filter(c => !c.hidden) ?? [];
  const active = conversations.find(c => c.id === activeId);
  const unread = conversations.reduce((sum, c) => sum + (c.muted || c.archived ? 0 : c.unread), 0);

  function open(id = "", expand = full, archivedMessages = false) {
    setArchiveId(archivedMessages ? id : "");
    minimize(false);
    if (expand) {
      setDock(null);
      window.location.hash = "castle/messages" + (id ? "/" + id : "");
    } else setDock(id);
  }
  async function start(memberIds: string[], name?: string) {
    const result = await chatRequest({ type: "start", memberIds, name });
    setFilter("All");
    open(result.conversationId);
    if (activeId === result.conversationId) void refresh();
  }
  return {
    activeId, active, full, dock, minimized, minimize, viewerId, contacts, conversations, unread, filter, setFilter, archiveId,
    incoming: data?.incoming, page: data?.page, error: query.error?.message, loading: query.isPending || query.isPlaceholderData,
    close: () => setDock(null), refresh, open, start, markVisible, showSent,
  };
}

const MessengerContext = createContext<ReturnType<typeof useChatSession> | null>(null);
export const useMessenger = () => useContext(MessengerContext);
export function useChat() {
  const chat = useMessenger();
  if (!chat) throw new Error("Sign in to use Castle Messenger.");
  return chat;
}

function Session({ children, viewerId, full, selected }: {
  children: ReactNode; viewerId: string; full: boolean; selected: string;
}) {
  const chat = useChatSession(viewerId, full, selected);
  return <MessengerContext.Provider value={chat}>
    <CallProvider viewerId={viewerId} incoming={chat.incoming}>{children}</CallProvider>
  </MessengerContext.Provider>;
}

export function MessengerProvider({ children, viewerId, full, selected }: {
  children: ReactNode; viewerId?: string; full: boolean; selected?: string;
}) {
  if (!viewerId) return children;
  return <Session key={viewerId} viewerId={viewerId} full={full}
    selected={selected && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(selected) ? selected : ""}>
    {children}
  </Session>;
}
