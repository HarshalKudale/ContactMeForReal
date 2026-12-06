import { useState } from "react";
import { CheckCircle2, ExternalLink, Loader2, ShieldAlert, ShieldCheck, Unplug, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { api, useApiMutation, useInstance } from "@/lib/api";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4 border-b py-3 text-sm last:border-0"><span className="text-muted-foreground">{label}</span><span className="text-right">{children}</span></div>;
}

function ConnectCloudflare({ source }: { source: "env" | "dashboard" | null }) {
  const [token, setToken] = useState("");
  const invalidate = [["instance"], ["destinations"], ["domains"]];
  const connect = useApiMutation((t: string) => api("/cloudflare/token", { method: "PUT", body: { token: t } }), invalidate);
  const disconnect = useApiMutation(() => api("/cloudflare/token", { method: "DELETE" }), invalidate);

  if (source === "env") {
    return <p className="pt-3 text-xs text-muted-foreground">The token comes from the <code>CF_API_TOKEN</code> Worker secret. Remove that secret (<code>wrangler secret delete CF_API_TOKEN</code>) if you'd rather manage it here.</p>;
  }
  if (source === "dashboard") {
    return (
      <div className="pt-3">
        <Button variant="outline" size="sm" disabled={disconnect.isPending} onClick={async () => {
          try { await disconnect.mutateAsync(undefined as never); toast.success("Cloudflare disconnected"); } catch (e) { toast.error((e as Error).message); }
        }}>{disconnect.isPending ? <Loader2 className="animate-spin" /> : <Unplug />} Disconnect</Button>
      </div>
    );
  }
  return (
    <form className="space-y-3 pt-3 text-sm" onSubmit={async (e) => {
      e.preventDefault();
      try { await connect.mutateAsync(token.trim()); setToken(""); toast.success("Cloudflare connected"); } catch (err) { toast.error((err as Error).message); }
    }}>
      <div className="flex items-center gap-1 text-amber-600"><ShieldAlert className="size-4" /> Not connected. You can still create mappings, but you'd have to type addresses and domains by hand.</div>
      <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
        <li>
          <a className="inline-flex items-center gap-1 underline" href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">Create an API token <ExternalLink className="size-3" /></a>
          {" "}(<i>Create Custom Token</i>) with <b>Account › Email Routing Addresses › Edit</b>, <b>Zone › Zone › Read</b> and <b>Zone › Email Sending › Read</b> (all zones).
        </li>
        <li>Paste it here. It's checked against Cloudflare, then stored in this Worker's D1 database. It's never sent back to the browser.</li>
      </ol>
      <div className="flex max-w-xl gap-2">
        <Input type="password" autoComplete="off" spellCheck={false} placeholder="Cloudflare API token" value={token} onChange={(e) => setToken(e.target.value)} required />
        <Button type="submit" disabled={connect.isPending || token.trim().length < 20}>{connect.isPending && <Loader2 className="animate-spin" />} Connect</Button>
      </div>
    </form>
  );
}

export default function SettingsPage() {
  const { data } = useInstance();
  const i = data?.instance;
  if (!i) return <Skeleton className="h-96" />;
  return (
    <>
      <PageHeader title="Settings" description="Instance configuration and your Cloudflare connection." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Instance</CardTitle></CardHeader>
          <CardContent>
            <Row label="Endpoint base URL"><code className="text-xs">{i.base_url}</code></Row>
            <Row label="Version">v{data?.version}</Row>
            <Row label="Mappings">{i.mappings}</Row>
            <Row label="Default retention">{i.default_retention_days ? `${i.default_retention_days} days` : "forever"}</Row>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Dashboard access</CardTitle></CardHeader>
          <CardContent>
            <Row label="Mode">{i.auth_mode === "access" ? <Badge className="gap-1"><ShieldCheck className="size-3" />Cloudflare Access</Badge> : <Badge variant="secondary" className="gap-1"><ShieldCheck className="size-3" />Password</Badge>}</Row>
            {i.auth_mode === "password" && (
              <p className="pt-3 text-xs text-muted-foreground">Want SSO and MFA? Create a Cloudflare Access application for this Worker, then set <code>ACCESS_TEAM_DOMAIN</code> and <code>ACCESS_AUD</code>. Add a <b>Bypass</b> policy for <code>/v1/*</code> so your forms keep working.</p>
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Cloudflare connection</CardTitle><CardDescription>Used to list your verified addresses and sending domains.</CardDescription></CardHeader>
          <CardContent>
            <Row label="API token">{i.cloudflare.token_configured ? <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="size-4" />connected{i.cloudflare.token_source === "env" ? " (Worker secret)" : ""}</span> : <span className="inline-flex items-center gap-1 text-amber-600"><XCircle className="size-4" />not connected</span>}</Row>
            <Row label="Account">{i.cloudflare.account_id ? <span className="font-mono text-xs">{i.cloudflare.account_name ? `${i.cloudflare.account_name} · ` : ""}{i.cloudflare.account_id}</span> : "—"}</Row>
            <ConnectCloudflare source={i.cloudflare.token_source} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
