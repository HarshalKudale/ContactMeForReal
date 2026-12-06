import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ExternalLink, Globe, Loader2, PlugZap, ShieldCheck, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { CopyButton } from "@/components/copy-button";
import { api, useApiMutation, useInstance } from "@/lib/api";
import { ChangePasswordCard } from "@/components/change-password-card";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4 border-b py-3 text-sm last:border-0"><span className="text-muted-foreground">{label}</span><span className="text-right">{children}</span></div>;
}

function RetentionSetting({ days }: { days: number }) {
  const [value, setValue] = useState(String(days));
  useEffect(() => setValue(String(days)), [days]);
  const save = useApiMutation((d: number) => api("/settings", { method: "PUT", body: { default_retention_days: d } }), [["instance"]]);
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 3650;
  return (
    <form className="space-y-2 pt-3" onSubmit={async (e) => {
      e.preventDefault();
      try { await save.mutateAsync(n); toast.success("Retention saved"); } catch (err) { toast.error((err as Error).message); }
    }}>
      <label className="text-sm text-muted-foreground" htmlFor="retention">Keep messages for (days, 0 = forever)</label>
      <div className="flex max-w-xs gap-2">
        <Input id="retention" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!valid || save.isPending || n === days}>{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
      </div>
      <p className="text-xs text-muted-foreground">Older messages are deleted automatically.</p>
    </form>
  );
}

function CloudflareCard({ cf }: { cf: { token_configured: boolean; token_unreadable: boolean; token_source: "env" | "dashboard" | null; account_name: string | null } }) {
  const disconnect = useApiMutation(() => api("/cloudflare/token", { method: "DELETE" }), [["instance"], ["destinations"], ["domains"]]);
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><PlugZap className="size-4" /> Cloudflare</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {cf.token_configured ? (
          <>
            <div className="flex items-center gap-2"><CheckCircle2 className="size-4 text-emerald-500" /> Connected{cf.account_name ? ` · ${cf.account_name}` : ""}</div>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline"><Link to="/addresses">Inboxes</Link></Button>
              {cf.token_source === "dashboard" && (
                <Button size="sm" variant="outline" disabled={disconnect.isPending} onClick={async () => { try { await disconnect.mutateAsync(undefined as never); toast.success("Disconnected"); } catch (e) { toast.error((e as Error).message); } }}>
                  {disconnect.isPending ? <Loader2 className="animate-spin" /> : <Unplug />} Disconnect
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="text-muted-foreground">{cf.token_unreadable ? "Reconnect needed — the saved token can't be read" : "Not connected"}</div>
            <Button asChild size="sm"><Link to="/connect">{cf.token_unreadable ? "Reconnect" : "Connect Cloudflare"}</Link></Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Where this Worker lives, and how to put it on the user's own domain (a one-time Cloudflare step). */
function AddressCard({ baseUrl }: { baseUrl: string }) {
  const host = new URL(baseUrl).hostname;
  const onWorkersDev = host.endsWith(".workers.dev");
  const workerName = host.split(".")[0];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Globe className="size-4" /> Your address</CardTitle>
        
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono"><span className="min-w-0 flex-1 truncate">{baseUrl}</span><CopyButton value={baseUrl} label="URL" /></div>
        {onWorkersDev ? (
          <Button asChild size="sm" variant="outline" className="w-fit">
            <a href={`https://dash.cloudflare.com/?to=/:account/workers/services/view/${encodeURIComponent(workerName)}/production/settings`} target="_blank" rel="noreferrer">Use your own domain <ExternalLink /></a>
          </Button>
        ) : <p className="text-muted-foreground">Using your own domain.</p>}
      </CardContent>
    </Card>
  );
}

export default function SettingsPage() {
  const { data } = useInstance();
  const i = data?.instance;
  if (!i) return <Skeleton className="h-96" />;
  return (
    <>
      <PageHeader title="Settings" description="Instance configuration." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Instance</CardTitle></CardHeader>
          <CardContent>
            <Row label="Version">v{data?.version}</Row>
            <Row label="Forms">{i.mappings}</Row>
            <RetentionSetting days={i.default_retention_days} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Dashboard access</CardTitle></CardHeader>
          <CardContent>
            <Row label="Mode">{i.auth_mode === "access" ? <Badge className="gap-1"><ShieldCheck className="size-3" />Cloudflare Access</Badge> : <Badge variant="secondary" className="gap-1"><ShieldCheck className="size-3" />Password</Badge>}</Row>
            {i.auth_mode === "password" && (
              <p className="pt-3 text-xs text-muted-foreground">Want single sign-on? See “Zero Trust” in the README.</p>
            )}
          </CardContent>
        </Card>
        {i.auth_mode === "password" && <ChangePasswordCard />}
        <CloudflareCard cf={i.cloudflare} />
        <AddressCard baseUrl={i.base_url} />
      </div>
    </>
  );
}
