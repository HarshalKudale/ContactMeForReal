import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SecretLine, Snippets } from "@/components/inbox/connect";
import { DestinationsSection } from "@/components/inbox/destinations-section";
import { Download } from "@/components/inbox/download";
import { EmailCard } from "@/components/inbox/email-card";
import { ProtectionTab } from "@/components/inbox/protection-tab";
import { fmtTime, request, useApiMutation, useSession } from "@/lib/api";
import { QUEUE_KEYS } from "@/lib/queue";
import type { Destination, Inbox } from "@shared/types";

export const SETTINGS_TABS = [["connect", "Connect"], ["alerts", "Alerts"], ["protection", "Protection"], ["webhook", "Webhook"], ["general", "General"]] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number][0];

/** `tab` null means closed. It lives in the address, so connecting an email provider can bring you straight back. */
export function SettingsDialog({ inbox, destinations, defaultRetention, tab, onTab, onDeleted }: {
  inbox: Inbox; destinations: Destination[]; defaultRetention: number; tab: SettingsTab | null; onTab: (t: SettingsTab | null) => void; onDeleted: () => void;
}) {
  const owner = !!useSession().data?.owner;
  return (
    <Dialog open={!!tab} onOpenChange={(o) => !o && onTab(null)}>
      <DialogContent className="max-h-[85svh] grid-cols-[minmax(0,1fr)] content-start overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{inbox.name} settings</DialogTitle>
          <DialogDescription>Slug <code>{inbox.slug}</code></DialogDescription>
        </DialogHeader>
        {tab && (
          <Tabs value={tab} onValueChange={(t) => onTab(t as SettingsTab)} className="min-w-0 gap-4">
            <TabsList className="h-auto! max-w-full flex-wrap justify-start">
              {SETTINGS_TABS.map(([value, label]) => <TabsTrigger key={value} value={value} className="h-7 flex-none">{label}</TabsTrigger>)}
            </TabsList>
            <TabsContent value="connect"><Connect inbox={inbox} /></TabsContent>
            <TabsContent value="alerts" className="space-y-6">
              {owner && <EmailCard inbox={inbox} />}
              <section className={owner ? "space-y-3 border-t pt-4" : "space-y-3"}>
                <h3 className="font-medium">Chat and push</h3>
                <DestinationsSection inboxId={inbox.id} destinations={destinations} />
              </section>
            </TabsContent>
            <TabsContent value="protection"><ProtectionTab inbox={inbox} /></TabsContent>
            <TabsContent value="webhook"><Webhook inbox={inbox} /></TabsContent>
            <TabsContent value="general"><General inbox={inbox} defaultRetention={defaultRetention} onDeleted={onDeleted} /></TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}

type Confirm = { title: string; text: string; action: string; run: () => void } | null;

function ConfirmDialog({ confirm, onClose }: { confirm: Confirm; onClose: () => void }) {
  return (
    <AlertDialog open={!!confirm} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{confirm?.title}</AlertDialogTitle><AlertDialogDescription>{confirm?.text}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={confirm?.run}>{confirm?.action}</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const failed = (e: unknown) => toast.error((e as Error).message);

function Connect({ inbox }: { inbox: Inbox }) {
  const [keys, setKeys] = useState<{ ingest?: string; agent?: string; master?: string }>({});
  const [confirm, setConfirm] = useState<Confirm>(null);
  const rotate = useApiMutation((which: "ingest" | "agent") => request<{ key: string }>(`/api/inboxes/${inbox.id}/rotate-key`, { method: "POST", body: { which } }));
  const master = useQuery<{ set: boolean }>({ queryKey: ["master-key"], queryFn: () => request("/api/auth/master-key") });
  const makeMaster = useApiMutation(() => request<{ key: string }>("/api/auth/master-key", { method: "POST" }), [["master-key"]]);
  const revokeMaster = useApiMutation(() => request("/api/auth/master-key", { method: "DELETE" }), [["master-key"]]);

  const replace = (which: "ingest" | "agent") =>
    setConfirm({
      title: `Replace the ${which} key?`,
      text: "The current key stops working immediately, so anything using it has to be updated.",
      action: "Replace key",
      run: () => void rotate.mutateAsync(which).then((r) => setKeys((k) => ({ ...k, [which]: r.key }))).catch(failed),
    });
  const newMaster = () => void makeMaster.mutateAsync(undefined as never).then((r) => setKeys((k) => ({ ...k, master: r.key }))).catch(failed);

  return (
    <div className="min-w-0 space-y-4">
      <p className="text-muted-foreground">Keys are only shown when they are made. Replace one to see a new key here.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => replace("ingest")}>New ingest key</Button>
        <Button variant="outline" size="sm" onClick={() => replace("agent")}>New agent key</Button>
      </div>
      {keys.ingest && <SecretLine label="Ingest key" value={keys.ingest} />}
      {keys.agent && <SecretLine label="Agent key" value={keys.agent} />}
      <Snippets inboxId={inbox.id} honeypot={inbox.honeypot_field} ingestKey={keys.ingest} agentKey={keys.agent} />
      <div className="space-y-2 border-t pt-4">
        <h3 className="font-medium">Master key</h3>
        <p className="text-muted-foreground">Opens all your inboxes over MCP, so one agent can hand work between them. {master.data?.set ? "One is active." : "None yet."}</p>
        {keys.master && <SecretLine label="Master key" value={keys.master} />}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => (master.data?.set
            ? setConfirm({ title: "Replace the master key?", text: "The current master key stops working immediately.", action: "Replace key", run: newMaster })
            : newMaster())}>{master.data?.set ? "Replace master key" : "Create master key"}</Button>
          {master.data?.set && <Button variant="ghost" size="sm" onClick={() => void revokeMaster.mutateAsync(undefined as never).then(() => setKeys((k) => ({ ...k, master: undefined }))).catch(failed)}>Revoke</Button>}
        </div>
      </div>
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

const EVENTS = [["message.created", "A message arrives"], ["message.replied", "Someone replies"]] as const;

function Webhook({ inbox }: { inbox: Inbox }) {
  const [url, setUrl] = useState(inbox.forward_url ?? "");
  const [events, setEvents] = useState<string[]>(inbox.forward_events);
  const [secret, setSecret] = useState("");
  const [generated, setGenerated] = useState<string | null>(null);
  const save = useApiMutation((body: object) => request<{ forward_secret?: string }>(`/api/inboxes/${inbox.id}`, { method: "PATCH", body }), QUEUE_KEYS);
  // Opening this tab is how you check on deliveries, so fetch the latest result then.
  const qc = useQueryClient();
  useEffect(() => { void qc.invalidateQueries({ queryKey: ["queue", inbox.id] }); }, [qc, inbox.id]);

  const apply = async (body: object, done: string) => {
    try {
      const r = await save.mutateAsync(body);
      if (r.forward_secret) setGenerated(r.forward_secret);
      toast.success(done);
      return true;
    } catch (e) { failed(e); return false; }
  };

  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      if (await apply({ forward_url: url.trim(), forward_events: events, ...(secret.trim() ? { forward_secret: secret.trim() } : {}) }, "Webhook saved")) setSecret("");
    }}>
      <Field>
        <FieldLabel htmlFor="forward-url">Send to (https)</FieldLabel>
        <Input id="forward-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/webhook" inputMode="url" />
        <FieldDescription>Leave empty to send nothing.</FieldDescription>
      </Field>
      <fieldset className="space-y-2">
        <legend className="mb-1 font-medium">When</legend>
        {EVENTS.map(([value, label]) => (
          <label key={value} className="flex items-center gap-2">
            <Checkbox checked={events.includes(value)} onCheckedChange={(v) => setEvents((s) => (v === true ? [...s, value] : s.filter((x) => x !== value)))} />
            {label} <code className="text-xs text-muted-foreground">{value}</code>
          </label>
        ))}
      </fieldset>
      <Field>
        <FieldLabel htmlFor="forward-secret">Signing secret</FieldLabel>
        <Input id="forward-secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={inbox.forward_secret_set ? "A secret is set. Paste to replace it." : "Optional"} maxLength={200} />
        <FieldDescription>Requests carry <code>X-Inbox-Signature</code>, an HMAC-SHA256 of timestamp and body.</FieldDescription>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void apply({ generate_forward_secret: true }, "New signing secret created")}>Generate secret</Button>
          {inbox.forward_secret_set && <Button type="button" variant="ghost" size="sm" onClick={() => void apply({ forward_secret: "" }, "Secret removed").then(() => setGenerated(null))}>Remove secret</Button>}
        </div>
      </Field>
      {generated && <SecretLine label="Signing secret" value={generated} />}
      {inbox.forward_last_at && (
        <p className={inbox.forward_last_status === "failed" ? "text-destructive" : "text-muted-foreground"}>
          Last delivery {fmtTime(inbox.forward_last_at)}: {inbox.forward_last_status === "failed" ? inbox.forward_last_error : "delivered"}
        </p>
      )}
      <Button type="submit" disabled={save.isPending}>Save webhook</Button>
    </form>
  );
}

function General({ inbox, defaultRetention, onDeleted }: { inbox: Inbox; defaultRetention: number; onDeleted: () => void }) {
  const [retention, setRetention] = useState(inbox.retention_days === null ? "" : String(inbox.retention_days));
  const [name, setName] = useState(inbox.name);
  const [description, setDescription] = useState(inbox.description ?? "");
  const [lease, setLease] = useState(String(inbox.default_lease_seconds));
  const [confirm, setConfirm] = useState<Confirm>(null);
  const save = useApiMutation((body: object) => request(`/api/inboxes/${inbox.id}`, { method: "PATCH", body }), QUEUE_KEYS);
  const remove = useApiMutation(() => request(`/api/inboxes/${inbox.id}`, { method: "DELETE" }));

  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      try { await save.mutateAsync({ name, description, default_lease_seconds: Number(lease), retention_days: retention.trim() === "" ? null : Number(retention) }); toast.success("Saved"); } catch (e) { failed(e); }
    }}>
      <Field><FieldLabel htmlFor="q-name">Name</FieldLabel><Input id="q-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
      <Field><FieldLabel htmlFor="q-description">Description</FieldLabel><Input id="q-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} /></Field>
      <Field>
        <FieldLabel htmlFor="q-lease">Lease (seconds)</FieldLabel>
        <Input id="q-lease" type="number" min={1} max={86400} value={lease} onChange={(e) => setLease(e.target.value)} />
        <FieldDescription>How long a claim lasts before another agent may take the message.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="q-retention">Delete finished messages after (days)</FieldLabel>
        <Input id="q-retention" type="number" min={0} max={3650} value={retention} onChange={(e) => setRetention(e.target.value)}
          placeholder={defaultRetention ? `Default: ${defaultRetention}` : "Default: never"} />
        <FieldDescription>Counted from when a message is done or failed. 0 keeps them forever. Unread and claimed messages are never deleted.</FieldDescription>
      </Field>
      <div className="space-y-2">
        <h3 className="font-medium">Download messages</h3>
        <Download inboxes={[inbox]} />
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
        <Button type="submit" disabled={save.isPending}>Save</Button>
        <Button type="button" variant="destructive" onClick={() => setConfirm({
          title: `Delete ${inbox.name}?`, text: "Its messages and replies are removed for good and its keys stop working.", action: "Delete inbox",
          run: () => void remove.mutateAsync(undefined as never).then(onDeleted).catch(failed),
        })}>Delete inbox</Button>
      </div>
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </form>
  );
}
