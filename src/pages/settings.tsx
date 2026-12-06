import { CheckCircle2, ExternalLink, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { CodeBlock } from "@/components/copy-button";
import { useInstance } from "@/lib/api";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4 border-b py-3 text-sm last:border-0"><span className="text-muted-foreground">{label}</span><span className="text-right">{children}</span></div>;
}

export default function SettingsPage() {
  const { data } = useInstance();
  const i = data?.instance;
  if (!i) return <Skeleton className="h-96" />;
  return (
    <>
      <PageHeader title="Settings" description="Instance configuration. These values come from your Worker's variables and secrets." />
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
            <Row label="API token">{i.cloudflare.token_configured ? <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="size-4" />configured</span> : <span className="inline-flex items-center gap-1 text-amber-600"><XCircle className="size-4" />not set</span>}</Row>
            <Row label="Account">{i.cloudflare.account_id ? <span className="font-mono text-xs">{i.cloudflare.account_name ? `${i.cloudflare.account_name} · ` : ""}{i.cloudflare.account_id}</span> : "—"}</Row>
            {!i.cloudflare.token_configured && (
              <div className="space-y-2 pt-3 text-sm"><div className="flex items-center gap-1 text-amber-600"><ShieldAlert className="size-4" /> Without a token you can still create mappings, but must type addresses and domains by hand.</div>
                <CodeBlock title="terminal" code="npx wrangler secret put CF_API_TOKEN" />
                <a className="inline-flex items-center gap-1 text-xs underline" href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">Create a token <ExternalLink className="size-3" /></a>
                <p className="text-xs text-muted-foreground">Permissions: Account › Email Routing Addresses › Edit · Zone › Zone › Read · Zone › Email Sending › Read.</p></div>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
