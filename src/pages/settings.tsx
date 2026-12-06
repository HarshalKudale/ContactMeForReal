import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConnectCloudflare } from "@/components/connect-cloudflare";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { api, useApiMutation, useInstance } from "@/lib/api";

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
      <label className="text-sm text-muted-foreground" htmlFor="retention">Keep message records for (days, 0 = forever)</label>
      <div className="flex max-w-xs gap-2">
        <Input id="retention" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!valid || save.isPending || n === days}>{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
      </div>
      <p className="text-xs text-muted-foreground">Old records are purged automatically. A mapping can override this on its own settings tab.</p>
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
            <RetentionSetting days={i.default_retention_days} />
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
          <CardHeader><CardTitle className="text-base">Cloudflare autofill <span className="font-normal text-muted-foreground">(optional)</span></CardTitle><CardDescription>Lets the dashboard list your sending domains and verified inboxes. Everything works without it.</CardDescription></CardHeader>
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
