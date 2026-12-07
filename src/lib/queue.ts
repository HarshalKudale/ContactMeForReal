import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { request } from "@/lib/api";
import type { Destination, Inbox, Message, QueueStatus, Reply } from "@shared/types";

export const STATUS_ORDER: QueueStatus[] = ["unread", "claimed", "failed", "done"];
export const STATUS_LABEL: Record<QueueStatus, string> = { unread: "Unread", claimed: "In progress", failed: "Failed", done: "Done" };
export const STATUS_DOT: Record<QueueStatus, string> = { unread: "bg-primary", claimed: "bg-sky-500", failed: "bg-destructive", done: "bg-emerald-500" };
export const PAGE_SIZE = 100;
/** The server stops counting at 1000. */
export const countLabel = (n: number) => (n >= 1000 ? "999+" : String(n));

export type QueueListItem = Inbox & { unread_count: number };

/** Polled slowly, so unread badges stay live: D1 bills rows read. Anything done here refreshes them at once. */
export const useQueues = () =>
  useQuery<{ inboxes: QueueListItem[] }>({ queryKey: ["queues"], queryFn: () => request("/api/inboxes"), refetchInterval: 30_000 });

export const useQueue = (id: string) =>
  useQuery<{ inbox: Inbox; counts: Record<QueueStatus, number>; destinations: Destination[]; default_retention_days: number }>({
    queryKey: ["queue", id], queryFn: () => request(`/api/inboxes/${id}`), refetchInterval: 20_000, retry: false,
  });

/** `id` null means every inbox of yours. */
export const queueMessagesQuery = (id: string | null, status: QueueStatus) => ({
  queryKey: ["queue-messages", id ?? "all", status],
  queryFn: () => request<{ messages: Message[] }>(`${id ? `/api/inboxes/${id}` : "/api"}/messages?status=${status}&limit=${PAGE_SIZE}`),
  refetchInterval: 20_000,
});

export const useAllCounts = () =>
  useQuery<{ counts: Record<QueueStatus, number> }>({ queryKey: ["queue", "all"], queryFn: () => request("/api/messages/counts"), refetchInterval: 20_000 });

export const useQueueMessage = (id: string | null) =>
  useQuery<{ message: Message & { replies: Reply[] } }>({
    queryKey: ["queue-message", id], queryFn: () => request(`/api/messages/${id}`), enabled: !!id, refetchInterval: 5_000, retry: false,
  });

/** Everything that changes when a message moves or is replied to. */
export const QUEUE_KEYS: unknown[][] = [["queues"], ["queue"], ["queue-messages"], ["queue-message"]];

/** The current time, re-read every second, for lease countdowns. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function leaseLabel(expiresAt: number | null, now: number): string {
  if (expiresAt === null) return "held until moved";
  const s = Math.ceil((expiresAt - now) / 1000);
  if (s <= 0) return "lease expired";
  const clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m left` : `${clock} left`;
}
