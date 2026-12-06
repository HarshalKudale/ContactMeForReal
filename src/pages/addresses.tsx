import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ExternalLink, Loader2, MailPlus, RefreshCw, ShieldCheck, Clock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { PageHeader } from "@/components/page-header";
import { api, useApiMutation, useDestinations } from "@/lib/api";
import type { DestinationAddress } from "@shared/types";
import { cn } from "@/lib/utils";

export default function Addresses() {
  const { data, isLoading, isFetching, error, refetch } = useDestinations();
  const [email, setEmail] = useState("");
  const [del, setDel] = useState<DestinationAddress | null>(null);
  const add = useApiMutation((e: string) => api("/cloudflare/destinations", { method: "POST", body: { email: e } }), [["destinations"]]);
  const remove = useApiMutation((id: string) => api(`/cloudflare/destinations/${encodeURIComponent(id)}`, { method: "DELETE" }), [["destinations"]]);

  return (
    <>
      <PageHeader
        title="Verified emails"
        description="Inboxes verified in your Cloudflare account. On the Workers Free plan, these are the only addresses mappings can deliver to."
        actions={<Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}><RefreshCw className={cn(isFetching && "animate-spin")} /> Refresh</Button>}
      />
      {!isLoading && !data?.configured && (
        <Alert><AlertTriangle /><AlertTitle>Cloudflare isn't connected yet</AlertTitle>
          <AlertDescription><Link className="underline" to="/settings">Connect your Cloudflare account in Settings</Link> to list and add verified addresses here. You can also manage them in{" "}
            <a className="inline-flex items-center gap-0.5 underline" href="https://dash.cloudflare.com/?to=/:account/email-service/routing" target="_blank" rel="noreferrer">Cloudflare <ExternalLink className="size-3" /></a>.</AlertDescription></Alert>
      )}
      {error && <Alert variant="destructive"><AlertTriangle /><AlertTitle>Couldn't load addresses</AlertTitle><AlertDescription>{(error as Error).message}</AlertDescription></Alert>}

      {data?.configured && (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">Add an address</CardTitle><CardDescription>Cloudflare emails it a verification link; it becomes usable as soon as it's clicked.</CardDescription></CardHeader>
            <CardContent>
              <form className="flex max-w-lg gap-2" onSubmit={async (e) => {
                e.preventDefault();
                try { await add.mutateAsync(email.trim().toLowerCase()); toast.success(`Verification email sent to ${email}`); setEmail(""); } catch (err) { toast.error((err as Error).message); }
              }}>
                <Input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                <Button type="submit" disabled={add.isPending}>{add.isPending ? <Loader2 className="animate-spin" /> : <MailPlus />} Add</Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>Address</TableHead><TableHead>Status</TableHead><TableHead>Used by</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
                <TableBody>
                  {data.addresses.length === 0 && <TableRow><TableCell colSpan={4} className="h-20 text-center text-muted-foreground">No destination addresses yet.</TableCell></TableRow>}
                  {data.addresses.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="font-medium">{a.email}</TableCell>
                      <TableCell>{a.verified ? <Badge variant="outline" className="gap-1 text-emerald-600 dark:text-emerald-400"><ShieldCheck className="size-3" />verified</Badge> : <Badge variant="outline" className="gap-1"><Clock className="size-3" />pending</Badge>}</TableCell>
                      <TableCell className="text-muted-foreground">{a.used_by.length ? a.used_by.join(", ") : "—"}</TableCell>
                      <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Delete ${a.email}`} onClick={() => setDel(a)}><Trash2 /></Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}

      <AlertDialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {del?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              {del?.used_by.length ? <>It is the receiver of <b>{del.used_by.join(", ")}</b> — those mappings will start failing. </> : null}
              Cloudflare also disables any Email Routing rules that forward to it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={async () => { if (del) { try { await remove.mutateAsync(del.id); toast.success("Address removed"); } catch (e) { toast.error((e as Error).message); } setDel(null); } }}>Remove</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
