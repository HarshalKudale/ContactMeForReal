import { useState } from "react";
import { Bot, Loader2, User } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Markdown } from "@/components/inbox/markdown";
import { PayloadView } from "@/components/inbox/payload-view";
import { fmtTime, request, useApiMutation, useSession } from "@/lib/api";
import { leaseLabel, QUEUE_KEYS, STATUS_DOT, STATUS_LABEL, STATUS_ORDER, useNow, useQueueMessage } from "@/lib/queue";
import { cn } from "@/lib/utils";
import type { QueueStatus } from "@shared/types";

const NAME_KEY = "ticketboard-reply-name";

export function MessageDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <Sheet open={!!id} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {id && <Detail key={id} id={id} />}
      </SheetContent>
    </Sheet>
  );
}

function Detail({ id }: { id: string }) {
  const { data, error, isLoading } = useQueueMessage(id);
  const { data: session } = useSession();
  const now = useNow();
  const [body, setBody] = useState("");
  const [reopen, setReopen] = useState(false);
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? "");
  const move = useApiMutation((status: QueueStatus) => request(`/api/messages/${id}`, { method: "PATCH", body: { status } }), QUEUE_KEYS);
  const send = useApiMutation((v: { body: string; sender_name: string; reopen: boolean }) => request(`/api/messages/${id}/replies`, { method: "POST", body: v }), QUEUE_KEYS);

  if (isLoading) return <div className="space-y-3 p-4"><SheetTitle className="sr-only">Loading message</SheetTitle><Skeleton className="h-6 w-2/3" /><Skeleton className="h-40" /></div>;
  if (error || !data) return <SheetHeader><SheetTitle>Message not found</SheetTitle><SheetDescription>{(error as Error)?.message}</SheetDescription></SheetHeader>;
  const m = data.message;
  const finished = m.status === "done" || m.status === "failed";
  const sender = name.trim() || session?.email || "Admin";

  const reply = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await send.mutateAsync({ body, sender_name: sender, reopen: finished && reopen });
      localStorage.setItem(NAME_KEY, name.trim());
      setBody("");
      setReopen(false);
      toast.success(finished && reopen ? "Replied and put back in the queue" : "Reply added");
    } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <>
      <SheetHeader className="border-b pr-12">
        <SheetTitle className="text-lg [overflow-wrap:anywhere]">{m.title}</SheetTitle>
        <SheetDescription>{[m.source, m.content_type, fmtTime(m.created_at), m.attempts > 0 && `${m.attempts} ${m.attempts === 1 ? "attempt" : "attempts"}`].filter(Boolean).join(" · ")}</SheetDescription>
        <div className="flex flex-wrap items-center gap-1 pt-2" role="group" aria-label="Status">
          {STATUS_ORDER.map((s) => (
            <Button key={s} size="sm" variant={m.status === s ? "secondary" : "ghost"} aria-pressed={m.status === s} disabled={move.isPending}
              onClick={() => s !== m.status && move.mutate(s, { onError: (e) => toast.error(e.message) })}>
              <span className={cn("size-2 rounded-full", STATUS_DOT[s])} />{STATUS_LABEL[s]}
            </Button>
          ))}
        </div>
      </SheetHeader>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        {m.status === "claimed" && <p className="text-muted-foreground">Claimed by <Badge variant="outline">{m.claimed_by}</Badge> · {leaseLabel(m.claim_expires_at, now)}</p>}
        {m.result && (
          <div className={cn("rounded-lg border px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere]", m.status === "failed" && "border-destructive/40 text-destructive")}>
            <p className="text-xs text-muted-foreground">{m.status === "done" ? "Result" : "Last reason"}</p>{m.result}
          </div>
        )}
        <section aria-label="Payload"><PayloadView message={m} /></section>

        <section aria-label="Replies" className="space-y-3">
          <h3 className="font-medium">Replies {m.replies.length > 0 && <span className="text-muted-foreground">{m.replies.length}</span>}</h3>
          {m.replies.length === 0 && <p className="text-muted-foreground">No replies yet.</p>}
          {m.replies.map((r) => (
            <article key={r.id} className="space-y-1.5 rounded-lg border p-3">
              <header className="flex items-center gap-2">
                <Badge variant="outline" className="gap-1">{r.sender_type === "agent" ? <Bot /> : <User />}{r.sender_type === "agent" ? "Agent" : "Human"}</Badge>
                <span className="truncate font-medium">{r.sender_name}</span>
                <time className="ml-auto shrink-0 text-xs text-muted-foreground">{fmtTime(r.created_at)}</time>
              </header>
              <Markdown source={r.body} />
            </article>
          ))}
        </section>
      </div>

      <form onSubmit={reply} className="space-y-2 border-t p-4">
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply (Markdown)" aria-label="Reply" rows={3} maxLength={20000} />
        <div className="flex flex-wrap items-center gap-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={session?.email ?? "Admin"} aria-label="Your name" className="h-7 w-36" maxLength={100} />
          <label className={cn("flex items-center gap-2", !finished && "text-muted-foreground")} title={finished ? undefined : "Only done or failed messages can be re-opened"}>
            <Checkbox checked={finished && reopen} disabled={!finished} onCheckedChange={(v) => setReopen(v === true)} />Reply &amp; Re-open
          </label>
          <Button type="submit" size="sm" className="ml-auto" disabled={!body.trim() || send.isPending}>{send.isPending && <Loader2 className="animate-spin" />}Send reply</Button>
        </div>
      </form>
    </>
  );
}
