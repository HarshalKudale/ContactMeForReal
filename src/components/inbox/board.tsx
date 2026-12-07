import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InboxDot } from "@/components/inbox/inbox-dot";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { timeAgo } from "@/lib/api";
import { countLabel, leaseLabel, STATUS_DOT, STATUS_LABEL, STATUS_ORDER, useNow } from "@/lib/queue";
import { cn } from "@/lib/utils";
import type { Message, QueueStatus } from "@shared/types";

const DRAG_TYPE = "application/x-ticketboard-message";

/** The four statuses as columns. Cards move by dragging, or with the card's menu. */
export function Board({ columns, counts, names, onOpen, onMove }: {
  columns: Record<QueueStatus, Message[]>;
  counts: Record<QueueStatus, number>;
  /** Inbox names, when cards from several inboxes are mixed. */
  names?: Map<string, string>;
  onOpen: (id: string) => void;
  onMove: (id: string, status: QueueStatus) => void;
}) {
  const [over, setOver] = useState<QueueStatus | null>(null);
  const now = useNow();
  return (
    <div className="grid h-full min-h-0 auto-cols-[minmax(240px,1fr)] grid-flow-col gap-3 overflow-x-auto p-3">
      {STATUS_ORDER.map((status) => (
        <section
          key={status} aria-label={STATUS_LABEL[status]} data-status={status}
          className={cn("flex min-h-0 flex-col rounded-xl border bg-muted/30", over === status && "border-primary bg-primary/5")}
          onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); setOver(status); } }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); }}
          onDrop={(e) => {
            e.preventDefault();
            setOver(null);
            const [id, from] = e.dataTransfer.getData(DRAG_TYPE).split(":");
            if (id && from !== status) onMove(id, status);
          }}
        >
          <h2 className="flex shrink-0 items-center gap-2 px-3 py-2 text-sm font-medium">
            <span className={cn("size-2 rounded-full", STATUS_DOT[status])} />{STATUS_LABEL[status]}
            <span className="text-muted-foreground tabular-nums">{countLabel(counts[status])}</span>
          </h2>
          <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
            {columns[status].map((m) => (
              <li
                key={m.id} draggable data-testid="card"
                onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, `${m.id}:${m.status}`); e.dataTransfer.effectAllowed = "move"; }}
                className="relative cursor-grab rounded-lg border bg-card shadow-xs active:cursor-grabbing"
              >
                <button type="button" onClick={() => onOpen(m.id)} className="block w-full space-y-1 rounded-lg p-3 pr-9 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{m.title}</span>
                  {names && <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><InboxDot id={m.inbox_id} /><span className="truncate">{names.get(m.inbox_id)}</span></span>}
                  <span className="block truncate text-xs text-muted-foreground">{[m.source, timeAgo(m.created_at)].filter(Boolean).join(" · ")}</span>
                  {status === "claimed" && (
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <Badge variant="outline" className="max-w-full truncate">{m.claimed_by}</Badge>
                      <span className={cn("tabular-nums", m.claim_expires_at !== null && m.claim_expires_at < now && "text-destructive")}>{leaseLabel(m.claim_expires_at, now)}</span>
                    </span>
                  )}
                  {status === "failed" && (
                    <>
                      <Badge variant="outline" className="text-destructive">{m.attempts} {m.attempts === 1 ? "attempt" : "attempts"}</Badge>
                      {m.result && <span className="line-clamp-2 text-xs text-destructive [overflow-wrap:anywhere]">{m.result}</span>}
                    </>
                  )}
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5" aria-label={`Move “${m.title}”`}><MoreHorizontal /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel>Move to</DropdownMenuLabel>
                    {STATUS_ORDER.filter((s) => s !== status).map((s) => <DropdownMenuItem key={s} onSelect={() => onMove(m.id, s)}>{STATUS_LABEL[s]}</DropdownMenuItem>)}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
            {columns[status].length === 0 && <li className="px-1 py-6 text-center text-xs text-muted-foreground">Nothing here</li>}
            {counts[status] > columns[status].length && columns[status].length > 0 && <li className="px-1 py-2 text-center text-xs text-muted-foreground">Showing the newest {columns[status].length}</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}
