import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, RotateCw, Trash2, FlaskConical, Globe, KeyRound, Info } from "lucide-react";
import { toast } from "sonner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { StatusBadge } from "@/components/status-badge";
import { api, fmtTime, timeAgo, useApiMutation } from "@/lib/api";
import type { MessageRecord } from "@shared/types";

const HINTS: Record<string, string> = {
  E_RECIPIENT_PLAN_RESTRICTED: "The receiver isn't a verified destination address. On the Workers Free plan Cloudflare only sends to verified addresses — verify it under Email Routing → Destination addresses.",
  E_RECIPIENT_NOT_ALLOWED: "The receiver isn't allowed, or the sender domain isn't onboarded to Email Sending.",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "The sender domain isn't onboarded to Email Sending (Compute → Email Service → Email Sending → Onboard domain).",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "The sender domain has no Email Sending configuration yet.",
  E_EMAIL_SENDING_NOT_READY: "Domain onboarding is still finishing. Resend in a few minutes.",
  E_RATE_LIMIT_EXCEEDED: "Cloudflare's per-zone sending rate was exceeded. Resend shortly.",
  E_DAILY_LIMIT_EXCEEDED: "Cloudflare's daily sending quota was reached.",
  E_RECIPIENT_SUPPRESSED: "The receiver is on Cloudflare's suppression list (e.g. after a bounce).",
  honeypot: "A hidden field was filled in — almost certainly a bot. Nothing was sent.",
  blocked_keyword: "A blocked keyword matched the content.",
  too_many_links: "More links than the mapping allows.",
  missing_field: "A required field was missing.",
  invalid_email: "The reply-to field wasn't a valid email address.",
};

export function MessagesTable({ messages, showMapping = false, loading }: { messages: MessageRecord[]; showMapping?: boolean; loading?: boolean }) {
  const [open, setOpen] = useState<MessageRecord | null>(null);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[110px]">Status</TableHead>
            {showMapping && <TableHead>Mapping</TableHead>}
            <TableHead>Subject / sender</TableHead>
            <TableHead className="hidden md:table-cell">Delivered to</TableHead>
            <TableHead className="w-[110px] text-right">When</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {messages.length === 0 && (
            <TableRow><TableCell colSpan={showMapping ? 5 : 4} className="h-24 text-center text-muted-foreground">{loading ? <Loader2 className="mx-auto size-4 animate-spin" /> : "No messages yet."}</TableCell></TableRow>
          )}
          {messages.map((m) => (
            <TableRow key={m.id} className="cursor-pointer" onClick={() => setOpen(m)}>
              <TableCell><StatusBadge status={m.status} /></TableCell>
              {showMapping && <TableCell className="font-medium">{m.mapping_name}</TableCell>}
              <TableCell className="max-w-[320px]">
                <div className="flex items-center gap-1.5 truncate">
                  {m.is_test && <Badge variant="outline" className="shrink-0 gap-1"><FlaskConical className="size-3" />test</Badge>}
                  <span className="truncate">{m.subject || <span className="text-muted-foreground">({m.error_code ?? "no subject"})</span>}</span>
                </div>
                <div className="truncate text-xs text-muted-foreground">{m.payload.find(([k]) => /email/i.test(k))?.[1] ?? m.origin ?? ""}</div>
              </TableCell>
              <TableCell className="hidden max-w-[220px] truncate text-muted-foreground md:table-cell">{m.receiver_email}</TableCell>
              <TableCell className="text-right text-muted-foreground" title={fmtTime(m.created_at)}>{timeAgo(m.created_at)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <MessageSheet message={open} onClose={() => setOpen(null)} />
    </>
  );
}

function MessageSheet({ message: m, onClose }: { message: MessageRecord | null; onClose: () => void }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const resend = useApiMutation((id: string) => api<{ ok: boolean }>(`/messages/${id}/resend`, { method: "POST" }), [["messages"], ["analytics"], ["mappings"]]);
  const del = useApiMutation((id: string) => api(`/messages/${id}`, { method: "DELETE" }), [["messages"], ["analytics"], ["mappings"]]);
  const hint = m?.error_code ? HINTS[m.error_code] : undefined;

  return (
    <>
      <Sheet open={!!m} onOpenChange={(o) => !o && onClose()}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {m && (
            <>
              <SheetHeader>
                <div className="flex items-center gap-2"><StatusBadge status={m.status} />{m.is_test && <Badge variant="outline">test</Badge>}</div>
                <SheetTitle className="break-words">{m.subject || "(no subject)"}</SheetTitle>
                <SheetDescription>{fmtTime(m.created_at)} · {m.mapping_name ? <Link className="underline" to={`/mappings/${m.mapping_id}`}>{m.mapping_name}</Link> : "mapping"}</SheetDescription>
              </SheetHeader>
              <div className="space-y-4 px-4 pb-6">
                {(m.error_code || hint) && (
                  <Alert variant={m.status === "failed" ? "destructive" : "default"}>
                    <Info />
                    <AlertTitle className="font-mono text-xs">{m.error_code}</AlertTitle>
                    <AlertDescription>{hint ?? m.error_message}{hint && m.error_message && m.status === "failed" ? <span className="mt-1 block text-xs opacity-80">{m.error_message}</span> : null}</AlertDescription>
                  </Alert>
                )}
                <section className="space-y-3">
                  <h3 className="text-xs font-medium uppercase text-muted-foreground">Payload</h3>
                  {m.payload.length === 0 && <p className="text-sm text-muted-foreground">Empty.</p>}
                  {m.payload.map(([k, v]) => (
                    <div key={k}><div className="text-xs font-medium text-muted-foreground">{k}</div><div className="whitespace-pre-wrap break-words text-sm">{v}</div></div>
                  ))}
                </section>
                <Separator />
                <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-sm">
                  <dt className="text-muted-foreground">From</dt><dd className="break-all">{m.sender_email}</dd>
                  <dt className="text-muted-foreground">Delivered to</dt><dd className="break-all">{m.receiver_email}</dd>
                  {m.reply_to && (<><dt className="text-muted-foreground">Reply-To</dt><dd className="break-all">{m.reply_to}</dd></>)}
                  <dt className="text-muted-foreground">Auth</dt><dd className="flex items-center gap-1">{m.auth_via === "api_key" ? <KeyRound className="size-3.5" /> : <Globe className="size-3.5" />}{m.auth_via ?? "—"}</dd>
                  {m.origin && (<><dt className="text-muted-foreground">Origin</dt><dd className="break-all">{m.origin}</dd></>)}
                  {m.country && (<><dt className="text-muted-foreground">Country</dt><dd>{m.country}</dd></>)}
                  {m.visitor_hash && (<><dt className="text-muted-foreground">Visitor</dt><dd className="font-mono text-xs">{m.visitor_hash}</dd></>)}
                  {m.duration_ms != null && (<><dt className="text-muted-foreground">Duration</dt><dd>{m.duration_ms} ms</dd></>)}
                  {m.email_id && (<><dt className="text-muted-foreground">Email ID</dt><dd className="break-all font-mono text-xs">{m.email_id}</dd></>)}
                  <dt className="text-muted-foreground">Record ID</dt><dd className="break-all font-mono text-xs">{m.id}</dd>
                </dl>
                <div className="flex gap-2 pt-2">
                  {m.status !== "honeypot" && (
                    <Button variant="outline" disabled={resend.isPending} onClick={async () => {
                      try { await resend.mutateAsync(m.id); toast.success("Resent"); onClose(); } catch (e) { toast.error((e as Error).message || "Resend failed — see the new record"); }
                    }}>{resend.isPending ? <Loader2 className="animate-spin" /> : <RotateCw />} Resend</Button>
                  )}
                  <Button variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 /> Delete</Button>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this record?</AlertDialogTitle><AlertDialogDescription>The stored copy is removed from the database. The email already delivered to the inbox is not affected.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={async () => { if (m) { await del.mutateAsync(m.id); toast.success("Deleted"); onClose(); } }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
