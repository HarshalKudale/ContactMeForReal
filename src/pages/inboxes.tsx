import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useIsFetching, useQueries, useQueryClient } from "@tanstack/react-query";
import { Inbox as InboxIcon, Kanban, List, Plug, RefreshCw, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Board } from "@/components/inbox/board";
import { InboxDot } from "@/components/inbox/inbox-dot";
import { MessageDrawer } from "@/components/inbox/message-drawer";
import { NewInboxDialog } from "@/components/inbox/new-inbox-dialog";
import { SettingsSheet, type SettingsSection } from "@/components/inbox/settings-sheet";
import { request, timeAgo, useApiMutation } from "@/lib/api";
import { previewOf, reconcile } from "@/lib/message-queue";
import { cn } from "@/lib/utils";
import { countLabel, leaseLabel, PAGE_SIZE, QUEUE_KEYS, queueMessagesQuery, STATUS_ORDER, useAllCounts, useNow, useQueue, useQueues, type QueueListItem } from "@/lib/queue";
import type { Message, QueueStatus } from "@shared/types";

const VIEW_KEY = "ticketboard-view";
const TAB_LABEL: Record<QueueStatus, string> = { unread: "Unread", claimed: "Claimed", failed: "Failed", done: "Done" };

type SetParams = (changes: Record<string, string | null>) => void;

export default function InboxesPage() {
  const { inboxId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const queues = useQueues();
  const creating = params.get("new") === "1";

  const set: SetParams = (changes) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      for (const [k, v] of Object.entries(changes)) if (v === null) next.delete(k); else next.set(k, v);
      return next;
    }, { replace: true });

  const any = !!queues.data?.inboxes.length;

  return (
    <>
      {inboxId ? <OneInbox key={inboxId} id={inboxId} params={params} set={set} /> : queues.isLoading ? <Skeleton className="m-4 h-40" />
        : any ? <AllInboxes params={params} set={set} /> : (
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

/** What is waiting, as a list of one status or a board of all four. `id` null means every inbox. */
function useMessages(id: string | null, params: URLSearchParams, serverCounts: Record<QueueStatus, number> | undefined) {
  const qc = useQueryClient();
  const key = id ?? "all";
  const fetching = useIsFetching({ queryKey: ["queue-messages", key] }) > 0;
  const [view, setView] = useState<"list" | "board">(() => (localStorage.getItem(VIEW_KEY) === "board" ? "board" : "list"));
  useEffect(() => localStorage.setItem(VIEW_KEY, view), [view]);
  // Switching view brings columns on screen that may have been fetched a while apart: get them all again.
  useEffect(() => { void qc.invalidateQueries({ queryKey: ["queue-messages", key] }); void qc.invalidateQueries({ queryKey: ["queue", key] }); }, [view, key, qc]);
  const status = STATUS_ORDER.find((s) => s === params.get("status")) ?? "unread";
  // The list shows one status; the board needs all four.
  const results = useQueries({ queries: STATUS_ORDER.map((s) => ({ ...queueMessagesQuery(id, s), enabled: view === "board" || s === status })) });
  const loaded = Object.fromEntries(STATUS_ORDER.flatMap((s, i) => (results[i].data ? [[s, results[i].data.messages]] : []))) as Partial<Record<QueueStatus, Message[]>>;
  // The sidebar's badges are polled less often than this page: refresh them when the unread count here changes.
  const unread = serverCounts?.unread;
  useEffect(() => { if (unread !== undefined) void qc.invalidateQueries({ queryKey: ["queues"] }); }, [unread, qc]);
  const { columns, counts } = reconcile(loaded, serverCounts ?? { unread: 0, claimed: 0, done: 0, failed: 0 }, PAGE_SIZE);
  return {
    view, setView, status, columns, counts, fetching,
    loading: results[STATUS_ORDER.indexOf(status)].isLoading,
    empty: STATUS_ORDER.every((s) => counts[s] === 0),
    refresh: () => QUEUE_KEYS.forEach((k) => void qc.invalidateQueries({ queryKey: k })),
  };
}
type Messages = ReturnType<typeof useMessages>;

function Toolbar({ title, subtitle, q, children }: { title: string; subtitle: string; q: Messages; children?: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b p-3">
      <div className="mr-auto min-w-0">
        <h1 className="truncate text-base font-semibold">{title}</h1>
        <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <Button variant="ghost" size="icon-sm" aria-label="Refresh" title="Refresh" onClick={q.refresh}>
        <RefreshCw className={cn(q.fetching && "animate-spin")} />
      </Button>
      {!q.empty && (
        <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={q.view} onValueChange={(v) => v && q.setView(v as "list" | "board")} aria-label="View">
          <ToggleGroupItem value="list"><List />Inbox</ToggleGroupItem>
          <ToggleGroupItem value="board"><Kanban />Board</ToggleGroupItem>
        </ToggleGroup>
      )}
      {children}
    </div>
  );
}

/** `names` is given when messages from several inboxes are mixed, so each one says where it is from. */
function Content({ q, names, set }: { q: Messages; names?: Map<string, string>; set: SetParams }) {
  const move = useApiMutation((v: { id: string; status: QueueStatus }) => request(`/api/messages/${v.id}`, { method: "PATCH", body: { status: v.status } }), QUEUE_KEYS);
  if (q.view === "board") {
    return (
      <div className="min-h-0 flex-1">
        <Board columns={q.columns} counts={q.counts} names={names} onOpen={(m) => set({ m })} onMove={(id, status) => move.mutate({ id, status }, { onError: (e) => toast.error(e.message) })} />
      </div>
    );
  }
  return (
    <>
      <Tabs value={q.status} onValueChange={(s) => set({ status: s })} className="shrink-0 border-b px-3 py-2">
        <TabsList>
          {STATUS_ORDER.map((s) => <TabsTrigger key={s} value={s}>{TAB_LABEL[s]} <span className="text-muted-foreground tabular-nums">{countLabel(q.counts[s])}</span></TabsTrigger>)}
        </TabsList>
      </Tabs>
      <MessageList messages={q.columns[q.status]} loading={q.loading} status={q.status} total={q.counts[q.status]} names={names} onOpen={(m) => set({ m })} />
    </>
  );
}

function Empty({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <InboxIcon className="mb-2 size-10 text-muted-foreground/50" />
      <h2 className="text-lg font-medium">{title}</h2>
      <p className="text-sm text-muted-foreground">{text}</p>
      {children}
    </div>
  );
}

function AllInboxes({ params, set }: { params: URLSearchParams; set: SetParams }) {
  const names = new Map(useQueues().data?.inboxes.map((i) => [i.id, i.name]));
  const counts = useAllCounts();
  const q = useMessages(null, params, counts.data?.counts);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar title="All inboxes" subtitle={`Messages from ${names.size === 1 ? "your inbox" : `all ${names.size} inboxes`}`} q={q} />
      {!counts.data ? (counts.error ? <p className="p-6 text-sm text-destructive">{(counts.error as Error).message}</p> : <Skeleton className="m-4 h-40" />)
        : q.empty ? <Empty title="No messages yet" text="Open an inbox on the left and connect it to start receiving" />
        : <Content q={q} names={names} set={set} />}
      <MessageDrawer id={params.get("m")} onClose={() => set({ m: null })} />
    </div>
  );
}

function OneInbox({ id, params, set }: { id: string; params: URLSearchParams; set: SetParams }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const queue = useQueue(id);
  const q = useMessages(id, params, queue.data?.counts);
  const openSettings = (section: SettingsSection | "all" | null) => set({ settings: section, ...(section ? {} : { provider: null }) });

  // Leaving a deleted inbox: drop it from the cached list first, so the sidebar doesn't offer it again.
  const leave = useCallback(() => {
    qc.setQueryData<{ inboxes: QueueListItem[] }>(["queues"], (d) => d && { inboxes: d.inboxes.filter((i) => i.id !== id) });
    void qc.invalidateQueries({ queryKey: ["queues"] });
    navigate("/inboxes", { replace: true });
  }, [id, navigate, qc]);
  // Deleted elsewhere, or a bad link.
  const gone = (queue.error as { status?: number } | null)?.status === 404;
  useEffect(() => { if (gone) leave(); }, [gone, leave]);

  if (!queue.data) return queue.error ? <p className="p-6 text-sm text-destructive">{(queue.error as Error).message}</p> : <Skeleton className="m-4 h-40" />;
  const { inbox, destinations, default_retention_days } = queue.data;
  const alertsFailing = (inbox.email_enabled && inbox.email_last_status === "failed") || destinations.some((d) => d.enabled && d.last_status === "failed");
  const connect = `/inboxes/${id}/connect`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar title={inbox.name} subtitle={inbox.description ?? inbox.slug} q={q}>
        {alertsFailing && <Button variant="ghost" size="sm" className="text-destructive" onClick={() => openSettings("alerts")}>Alerts are failing</Button>}
        {inbox.forward_last_status === "failed" && <Button variant="ghost" size="sm" className="text-destructive" onClick={() => openSettings("webhook")}>Webhook is failing</Button>}
        {!q.empty && <Button asChild variant="outline" size="sm"><Link to={connect}><Plug />Connect</Link></Button>}
        <Button variant="outline" size="sm" onClick={() => openSettings("general")}><SlidersHorizontal />Settings</Button>
      </Toolbar>

      {q.empty ? (
        <Empty title="It's empty" text="Connect this inbox to start receiving">
          <Button asChild className="mt-2"><Link to={connect}><Plug />Connect this inbox</Link></Button>
        </Empty>
      ) : <Content q={q} set={set} />}

      <MessageDrawer id={params.get("m")} onClose={() => set({ m: null })} />
      <SettingsSheet inbox={inbox} destinations={destinations} defaultRetention={default_retention_days} open={params.get("settings")} onOpen={openSettings} onDeleted={leave} />
    </div>
  );
}

function MessageList({ messages, loading, status, total, names, onOpen }: { messages: Message[]; loading: boolean; status: QueueStatus; total: number; names?: Map<string, string>; onOpen: (id: string) => void }) {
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
            {names && <span className="flex max-w-28 shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:max-w-40"><InboxDot id={m.inbox_id} /><span className="truncate">{names.get(m.inbox_id)}</span></span>}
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
