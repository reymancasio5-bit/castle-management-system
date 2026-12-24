"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { z } from "zod";
import { accessEvent } from "@/lib/domain";
import { requestJson } from "@/lib/api";
import { useCastle } from "../castle-context";
import { Empty } from "./presentation";
import styles from "./access.module.css";

const pageSchema = z.object({ events: accessEvent.array(), next: z.string().optional() });
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function AccessHistory() {
  const { workspace, mode } = useCastle();
  const query = useInfiniteQuery({
    queryKey: ["access", "history", workspace.viewerId], enabled: mode !== "demo", retry: false,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => pageSchema.parse(await requestJson("/api/access", { type: "history", before: pageParam })),
    getNextPageParam: page => page.next,
  });
  const events = mode === "demo" ? workspace.accessHistory ?? [] : query.data?.pages.flatMap(page => page.events) ?? [];
  return <section className={styles.directory} aria-label="Access changes">
    {events.length > 0 ? <ol className={styles.history}>
      {events.map(event => <li key={event.id}>
        <div><strong>{event.target}</strong>{event.email && <small>{event.email}</small>}</div>
        <div><strong>{event.action}</strong><small>{event.detail}</small></div>
        <div><span>By {event.actor}</span><small><time dateTime={event.createdAt}>{timestamp.format(new Date(event.createdAt))}</time></small></div>
      </li>)}
    </ol> : mode !== "demo" && query.isPending ? <Empty>Loading access history…</Empty> :
      !query.isError && <Empty>Invitations and access changes will appear here.</Empty>}
    {query.isError ? <div className={styles.more} role="alert">Couldn’t load access history.
      <button className="ops-btn" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>Try Again</button>
    </div> : query.hasNextPage && <div className={styles.more}>
      <button className="ops-btn" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
        {query.isFetchingNextPage ? "Loading…" : "Show Earlier Changes"}
      </button>
    </div>}
  </section>;
}
