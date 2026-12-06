import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FlaskConical, Globe, KeyRound, Loader2, Pause, Play, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { AnalyticsPanel } from "@/components/analytics-panel";
import { CopyButton } from "@/components/copy-button";
import { DeliveryTest } from "@/components/delivery-test";
import { EmailPicker } from "@/components/email-picker";
import { IntegrationGuide } from "@/components/integration-guide";
import { MessagesBrowser } from "@/pages/messages";
import { MessagesTable } from "@/components/messages-table";
import { PageHeader } from "@/components/page-header";
import { BasicsSection, ContentSection, FiltersSection, SecuritySection, SenderSection, draftToBody, mappingToDraft, senderEmail, type Draft } from "@/components/mapping-form";
import { api, timeAgo, useApiMutation, useInstance, useMapping, useMessages } from "@/lib/api";

export default function MappingDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "overview";
  const { data, isLoading } = useMapping(id);
  const { data: instance } = useInstance();
  const { data: recent } = useMessages({ mapping: id });
  const [d, setD] = useState<Draft | null>(null);
  const [testId, setTestId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<string | null>(null);

  const m = data?.mapping;
  useEffect(() => { if (m) setD(mappingToDraft(m)); }, [m?.updated_at, m?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = [["mapping", id], ["mappings"], ["messages"], ["analytics"], ["instance"]];
  const patch = useApiMutation((body: unknown) => api(`/mappings/${id}`, { method: "PATCH", body }), refresh);
  const remove = useApiMutation(() => api(`/mappings/${id}`, { method: "DELETE" }), refresh);
  const sendTest = useApiMutation(() => api<{ ok: boolean }>(`/mappings/${id}/send-test`, { method: "POST" }), refresh);
  const addKey = useApiMutation((name: string) => api<{ api_key: string }>(`/mappings/${id}/keys`, { method: "POST", body: { name } }), refresh);
  const delKey = useApiMutation((keyId: string) => api(`/mappings/${id}/keys/${keyId}`, { method: "DELETE" }), refresh);

  if (isLoading || !m || !d) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-96" /></div>;

  const set = (p: Partial<Draft>) => setD((x) => ({ ...x!, ...p }));
  const sender = senderEmail(d);
  const receiver = d.receiver_email.trim().toLowerCase();
  const deliveryChanged = sender !== m.sender_email || receiver !== m.receiver_email;
  const baseUrl = instance?.instance.base_url ?? location.origin;
  const dirty = JSON.stringify(draftToBody(d)) !== JSON.stringify(draftToBody(mappingToDraft(m)));

  const save = async () => {
    try {
      await patch.mutateAsync({ ...draftToBody(d), ...(deliveryChanged ? { test_id: testId } : {}), turnstile_secret: d.turnstile_secret === m.turnstile_secret ? undefined : d.turnstile_secret });
      toast.success("Settings saved");
      setTestId(null);
    } catch (e) { toast.error((e as Error).message); }
  };

  const toggleStatus = async () => {
    try { await patch.mutateAsync({ status: m.status === "active" ? "paused" : "active" }); toast.success(m.status === "active" ? "Mapping paused — submissions are rejected" : "Mapping resumed"); }
    catch (e) { toast.error((e as Error).message); }
  };
  const runTest = async () => {
    try { await sendTest.mutateAsync(undefined as never); toast.success(`Test submission delivered to ${m.receiver_email}`); }
    catch (e) { toast.error(`Test failed: ${(e as Error).message}`); }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-2">{m.name}
          <Badge variant={m.status === "active" ? "secondary" : "outline"}>{m.status}</Badge>
          <Badge variant="outline" className="gap-1">{m.mode === "server" ? <KeyRound className="size-3" /> : <Globe className="size-3" />}{m.mode}</Badge></span>}
        description={<span className="font-mono text-xs">{m.sender_email} → {m.receiver_email}</span>}
        actions={<>
          <Button variant="outline" size="sm" onClick={runTest} disabled={sendTest.isPending}>{sendTest.isPending ? <Loader2 className="animate-spin" /> : <FlaskConical />} Send test submission</Button>
          <Button variant="outline" size="sm" onClick={toggleStatus} disabled={patch.isPending}>{m.status === "active" ? <><Pause /> Pause</> : <><Play /> Resume</>}</Button>
        </>}
      />

      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="messages">Messages</TabsTrigger>
          <TabsTrigger value="integration">Integration</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6 pt-4">
          <AnalyticsPanel mappingId={id} />
          <Card><CardHeader><CardTitle className="text-base">Recent messages</CardTitle></CardHeader><CardContent><MessagesTable messages={(recent?.messages ?? []).slice(0, 8)} /></CardContent></Card>
        </TabsContent>

        <TabsContent value="messages" className="pt-4"><MessagesBrowser mappingId={id} /></TabsContent>

        <TabsContent value="integration" className="space-y-6 pt-4">
          <Card><CardHeader><CardTitle className="text-base">Send submissions</CardTitle><CardDescription>{m.mode === "server" ? "Call this endpoint from your backend with an API key." : "Post to this endpoint from pages on your allowed origins."}</CardDescription></CardHeader>
            <CardContent><IntegrationGuide mapping={m} baseUrl={baseUrl} apiKey={newKey} /></CardContent></Card>

          {m.mode === "server" && (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between">
                <div><CardTitle className="text-base">API keys</CardTitle><CardDescription>Only a hash is stored. Rotate by creating a new key, deploying it, then revoking the old one.</CardDescription></div>
                <Button size="sm" onClick={async () => { try { const r = await addKey.mutateAsync(`Key ${(data?.keys.length ?? 0) + 1}`); setNewKey(r.api_key); } catch (e) { toast.error((e as Error).message); } }} disabled={addKey.isPending}><Plus /> New key</Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {newKey && (
                  <Alert className="border-amber-500/40 bg-amber-500/5"><KeyRound /><AlertTitle>New key — copy it now, it won't be shown again</AlertTitle>
                    <AlertDescription><div className="mt-1 flex items-center gap-2 rounded-md border bg-background px-3 py-2 font-mono text-sm"><span className="min-w-0 flex-1 break-all">{newKey}</span><CopyButton value={newKey} label="key" /></div></AlertDescription></Alert>
                )}
                <Table>
                  <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Key</TableHead><TableHead>Last used</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
                  <TableBody>
                    {data!.keys.map((k) => (
                      <TableRow key={k.id} className={k.revoked_at ? "opacity-50" : ""}>
                        <TableCell>{k.name} {k.revoked_at && <Badge variant="outline">revoked</Badge>}</TableCell>
                        <TableCell className="font-mono text-xs">{k.prefix}…</TableCell>
                        <TableCell className="text-muted-foreground">{timeAgo(k.last_used_at)}</TableCell>
                        <TableCell>{!k.revoked_at && <Button variant="ghost" size="icon-sm" aria-label="Revoke key" onClick={() => setRevoke(k.id)}><Trash2 /></Button>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="settings" className="space-y-6 pt-4">
          <Card><CardHeader><CardTitle className="text-base">General</CardTitle></CardHeader><CardContent><BasicsSection d={d} set={set} modeLocked /></CardContent></Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Delivery</CardTitle><CardDescription>Changing the sender or receiver requires a fresh test confirmation.</CardDescription></CardHeader>
            <CardContent className="space-y-6">
              <SenderSection d={d} set={set} />
              <Field><FieldLabel htmlFor="receiver">Receiving email</FieldLabel><EmailPicker id="receiver" value={d.receiver_email} onChange={(v) => set({ receiver_email: v })} /><FieldDescription>Must be a verified destination address in your Cloudflare account.</FieldDescription></Field>
              {deliveryChanged && <DeliveryTest sender={sender} receiver={receiver} onConfirmed={setTestId} />}
            </CardContent>
          </Card>
          <Card><CardHeader><CardTitle className="text-base">Callers & security</CardTitle></CardHeader><CardContent><SecuritySection d={d} set={set} /></CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Message</CardTitle></CardHeader><CardContent><ContentSection d={d} set={set} /></CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Filters & retention</CardTitle><CardDescription>Applied before anything is emailed. Rejected submissions are still recorded.</CardDescription></CardHeader><CardContent><FiltersSection d={d} set={set} /></CardContent></Card>

          <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-lg border bg-background/95 p-3 shadow-lg backdrop-blur">
            <span className="text-sm text-muted-foreground">{deliveryChanged && !testId ? "Confirm the new sender/receiver to save." : dirty ? "You have unsaved changes." : "All changes saved."}</span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => { setD(mappingToDraft(m)); setTestId(null); }} disabled={!dirty}>Discard</Button>
              <Button onClick={save} disabled={!dirty || patch.isPending || (deliveryChanged && !testId)}>{patch.isPending ? <Loader2 className="animate-spin" /> : <Save />} Save changes</Button>
            </div>
          </div>

          <Card className="border-destructive/40">
            <CardHeader><CardTitle className="text-base text-destructive">Danger zone</CardTitle><CardDescription>Deleting a mapping removes its API keys and every stored message. Forms posting to it will get 404.</CardDescription></CardHeader>
            <CardContent><Button variant="destructive" onClick={() => setConfirmDelete(true)}><Trash2 /> Delete mapping</Button></CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete “{m.name}”?</AlertDialogTitle><AlertDialogDescription>This permanently deletes the mapping, its API keys and all stored messages.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={async () => { await remove.mutateAsync(undefined as never); qc.removeQueries({ queryKey: ["mapping", id] }); toast.success("Mapping deleted"); navigate("/mappings"); }}>Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!revoke} onOpenChange={(o) => !o && setRevoke(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Revoke this key?</AlertDialogTitle><AlertDialogDescription>Backends using it will immediately start getting 401.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={async () => { if (revoke) { await delKey.mutateAsync(revoke); toast.success("Key revoked"); setRevoke(null); } }}>Revoke</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
