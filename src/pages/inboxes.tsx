import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useIsFetching, useQueries, useQueryClient } from "@tanstack/react-query";
import { Inbox as InboxIcon, Kanban, List, Plug, RefreshCw, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Board } from "@/components/inbox/board";
import { MessageDrawer } from "@/components/inbox/message-drawer";
import { NewInboxDialog } from "@/components/inbox/new-inbox-dialog";
import { SETTINGS_TABS, SettingsDialog, type SettingsTab } from "@/components/inbox/settings-dialog";
import { request, timeAgo, useApiMutation } from "@/lib/api";
import { previewOf, reconcile } from "@/lib/message-queue";
import { cn } from "@/lib/utils";
import { countLabel, leaseLabel, PAGE_SIZE, QUEUE_KEYS, queueMessagesQuery, STATUS_ORDER, useNow, useQueue, useQueues, type QueueListItem } from "@/lib/queue";
import type { Message, QueueStatus } from "@shared/types";

const VIEW_KEY = "cmfr-view";
const TAB_LABEL: Record<QueueStatus, string> = { unread: "Unread", claimed: "Claimed", failed: "Failed", done: "Done" };

export default function InboxesPage() {
  const { inboxId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const queues = useQueues();
  const creating = params.get("new") === "1";

  const set = (changes: Record<string, string | null>) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      for (const [k, v] of Object.entries(changes)) if (v === null) next.delete(k); else next.set(k, v);
      return next;
    }, { replace: true });

  const first = queues.data?.inboxes[0];
  if (!inboxId && !creating && first) return <Navigate to={`/inboxes/${first.id}`} replace />;

  return (
    <>
      {inboxId ? <Queue key={inboxId} id={inboxId} params={params} set={set} /> : queues.isLoading ? <Skeleton className="m-4 h-40" /> : !first && (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <InboxIcon className="size-10 text-muted-foreground/50" />
          <h1 className="text-lg font-medium">No inboxes yet</h1>
          <p className="max-w-sm text-sm text-muted-foreground">Send form submissions, webhooks, reports or tasks to an inbox. Read them here, get alerts, and let agents claim them over REST or MCP.</p>
          <Button onClick={() => set({ new: "1" })}>New inbox</Button>
        </div>
      )}
      <NewInboxDialog open={creating} onClose={() => set({ new: null })} onCreated={(id) => navigate(`/inboxes/${id}`, { replace: true })} />
    </>
  );
}

function Queue({ id, params, set }: { id: string; params: URLSearchParams; set: (c: Record<string, string | null>) => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const queue = useQueue(id);
  const fetching = useIsFetching({ queryKey: ["queue-messages", id] }) > 0;
  const settings = SETTINGS_TABS.find(([t]) => t === params.get("settings"))?.[0] ?? null;
  const openSettings = (t: SettingsTab | null) => set({ settings: t, ...(t ? {} : { provider: null }) });
  const [view, setView] = useState<"list" | "board">(() => (localStorage.getItem(VIEW_KEY) === "board" ? "board" : "list"));
  useEffect(() => localStorage.setItem(VIEW_KEY, view), [view]);
  // Switching view brings columns on screen that may have been fetched a while apart: get them all again.
  useEffect(() => { void qc.invalidateQueries({ queryKey: ["queue-messages", id] }); void qc.invalidateQueries({ queryKey: ["queue", id] }); }, [view, id, qc]);
  const status = STATUS_ORDER.find((s) => s === params.get("status")) ?? "unread";
  // The list shows one status; the board needs all four.
  const results = useQueries({ queries: STATUS_ORDER.map((s) => ({ ...queueMessagesQuery(id, s), enabled: view === "board" || s === status })) });
  const loaded = Object.fromEntries(STATUS_ORDER.flatMap((s, i) => (results[i].data ? [[s, results[i].data.messages]] : []))) as Partial<Record<QueueStatus, Message[]>>;
  const move = useApiMutation((v: { id: string; status: QueueStatus }) => request(`/api/messages/${v.id}`, { method: "PATCH", body: { status: v.status } }), QUEUE_KEYS);

  // Leaving a deleted inbox: drop it from the cached list first, or /inboxes would send us straight back to it.
  const leave = useCallback(() => {
    qc.setQueryData<{ inboxes: QueueListItem[] }>(["queues"], (d) => d && { inboxes: d.inboxes.filter((i) => i.id !== id) });
    void qc.invalidateQueries({ queryKey: ["queues"] });
    navigate("/inboxes", { replace: true });
  }, [id, navigate, qc]);
  // Deleted elsewhere, or a bad link.
  // The sidebar's badges are polled less often than this page: refresh them when the unread count here changes.
  const unread = queue.data?.counts.unread;
  useEffect(() => { if (unread !== undefined) void qc.invalidateQueries({ queryKey: ["queues"] }); }, [unread, qc]);
  const gone = (queue.error as { status?: number } | null)?.status === 404;
  useEffect(() => { if (gone) leave(); }, [gone, leave]);

  if (!queue.data) return queue.error ? <p className="p-6 text-sm text-destructive">{(queue.error as Error).message}</p> : <Skeleton className="m-4 h-40" />;
  const { inbox, destinations, default_retention_days } = queue.data;
  const alertsFailing = (inbox.email_enabled && inbox.email_last_status === "failed") || destinations.some((d) => d.enabled && d.last_status === "failed");
  const { columns, counts } = reconcile(loaded, queue.data.counts, PAGE_SIZE);
  const current = results[STATUS_ORDER.indexOf(status)];
  const empty = STATUS_ORDER.every((s) => counts[s] === 0);
  const connect = `/inboxes/${id}/connect`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b p-3">
        <div className="mr-auto min-w-0">
          <h1 className="truncate text-base font-semibold">{inbox.name}</h1>
          <p className="truncate text-xs text-muted-foreground">{inbox.description ?? inbox.slug}</p>
        </div>
        {alertsFailing && <Button variant="ghost" size="sm" className="text-destructive" onClick={() => openSettings("alerts")}>Alerts are failing</Button>}
        {inbox.forward_last_status === "failed" && <Button variant="ghost" size="sm" className="text-destructive" onClick={() => openSettings("webhook")}>Webhook is failing</Button>}
        <Button variant="ghost" size="icon-sm" aria-label="Refresh" title="Refresh" onClick={() => QUEUE_KEYS.forEach((k) => void qc.invalidateQueries({ queryKey: k }))}>
          <RefreshCw className={cn(fetching && "animate-spin")} />
        </Button>
        {!empty && (
          <>
            <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={view} onValueChange={(v) => v && setView(v as "list" | "board")} aria-label="View">
              <ToggleGroupItem value="list"><List />Inbox</ToggleGroupItem>
              <ToggleGroupItem value="board"><Kanban />Board</ToggleGroupItem>
            </ToggleGroup>
            <Button asChild variant="outline" size="sm"><Link to={connect}><Plug />Connect</Link></Button>
          </>
        )}
        <Button variant="outline" size="sm" onClick={() => openSettings("general")}><SlidersHorizontal />Settings</Button>
      </div>

      {empty ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <InboxIcon className="mb-2 size-10 text-muted-foreground/50" />
          <h2 className="text-lg font-medium">It's empty</h2>
          <p className="text-sm text-muted-foreground">Connect this inbox to start receiving</p>
          <Button asChild className="mt-2"><Link to={connect}><Plug />Connect this inbox</Link></Button>
        </div>
      ) : view === "board" ? (
        <div className="min-h-0 flex-1">
          <Board columns={columns} counts={counts} onOpen={(m) => set({ m })} onMove={(mid, s) => move.mutate({ id: mid, status: s }, { onError: (e) => toast.error(e.message) })} />
        </div>
      ) : (
        <>
          <Tabs value={status} onValueChange={(s) => set({ status: s })} className="shrink-0 border-b px-3 py-2">
            <TabsList>
              {STATUS_ORDER.map((s) => <TabsTrigger key={s} value={s}>{TAB_LABEL[s]} <span className="text-muted-foreground tabular-nums">{countLabel(counts[s])}</span></TabsTrigger>)}
            </TabsList>
          </Tabs>
          <MessageList messages={columns[status]} loading={current.isLoading} status={status} total={counts[status]} onOpen={(m) => set({ m })} />
        </>
      )}

      <MessageDrawer id={params.get("m")} onClose={() => set({ m: null })} />
      <SettingsDialog inbox={inbox} destinations={destinations} defaultRetention={default_retention_days} tab={settings} onTab={openSettings} onDeleted={leave} />
    </div>
  );
}

function MessageList({ messages, loading, status, total, onOpen }: { messages: Message[]; loading: boolean; status: QueueStatus; total: number; onOpen: (id: string) => void }) {
  const now = useNow();
  if (loading) return <Skeleton className="m-3 h-24" />;
  if (messages.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
        <InboxIcon className="size-9 text-muted-foreground/50" />
        <p className="font-medium">No {TAB_LABEL[status].toLowerCase()} messages</p>
      </div>
    );
  }
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto">
      {messages.map((m) => (
        <li key={m.id}>
          <button type="button" onClick={() => onOpen(m.id)} className="flex w-full items-center gap-3 border-b px-4 py-3 text-left outline-none hover:bg-muted/50 focus-visible:bg-muted/50">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{m.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{m.status === "failed" && m.result ? m.result : previewOf(m)}</span>
            </span>
            {m.source && <Badge variant="outline" className="hidden max-w-40 truncate sm:inline-flex">{m.source}</Badge>}
            {m.status === "claimed" && <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums md:inline">{m.claimed_by} · {leaseLabel(m.claim_expires_at, now)}</span>}
            {m.status === "failed" && <Badge variant="outline" className="text-destructive">{m.attempts}×</Badge>}
            <time className="w-16 shrink-0 text-right text-xs text-muted-foreground">{timeAgo(m.created_at)}</time>
          </button>
        </li>
      ))}
      {total > messages.length && <li className="p-3 text-center text-xs text-muted-foreground">Showing the newest {messages.length} of {countLabel(total)}</li>}
    </ul>
  );
}
