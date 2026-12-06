import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Circle, Clock, ExternalLink, Loader2, MailPlus, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { ConnectCloudflare } from "@/components/connect-cloudflare";
import { api, useApiMutation, useDestinations, useDomains, useInstance, useMappings } from "@/lib/api";
import { cn } from "@/lib/utils";

function Step({ n, done, title, description, children }: { n: number; done: boolean; title: string; description?: string; children?: React.ReactNode }) {
  return (
    <Card className={cn(done && "bg-muted/30")}>
      <CardHeader>
        <div className="flex items-start gap-3">
          {done ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <Circle className="mt-0.5 size-5 shrink-0 text-muted-foreground" />}
          <div className="min-w-0">
            <CardTitle className="text-base"><span className="text-muted-foreground">{n}.</span> {title}</CardTitle>
            {description && <CardDescription className="mt-1">{description}</CardDescription>}
          </div>
        </div>
      </CardHeader>
      {children && <CardContent className="pl-14 pt-0 text-sm">{children}</CardContent>}
    </Card>
  );
}

/** First-run checklist. Everything is detected from the connected Cloudflare account, so it re-checks itself. */
export default function SetupPage() {
  const qc = useQueryClient();
  const instance = useInstance();
  const domains = useDomains();
  const destinations = useDestinations();
  const mappings = useMappings();
  const [email, setEmail] = useState("");
  const add = useApiMutation((e: string) => api("/cloudflare/destinations", { method: "POST", body: { email: e } }), [["destinations"]]);
  const [checking, setChecking] = useState(false);

  const i = instance.data?.instance;
  if (!i) return <Skeleton className="h-96" />;

  const connected = i.cloudflare.token_configured;
  const sendingDomains = (domains.data?.domains ?? []).filter((d) => d.enabled);
  const addresses = destinations.data?.addresses ?? [];
  const verified = addresses.filter((a) => a.verified);
  const hasMappings = (mappings.data?.mappings.length ?? 0) > 0;

  const recheck = async () => {
    setChecking(true);
    try {
      await api("/cloudflare/refresh", { method: "POST", body: {} });
      await Promise.all([qc.invalidateQueries({ queryKey: ["domains"] }), qc.invalidateQueries({ queryKey: ["destinations"] }), qc.invalidateQueries({ queryKey: ["instance"] })]);
    } finally { setChecking(false); }
  };

  const Recheck = () => (
    <Button variant="outline" size="sm" onClick={recheck} disabled={checking}><RefreshCw className={cn(checking && "animate-spin")} /> Check again</Button>
  );

  return (
    <>
      <PageHeader title="Set up ContactMeForReal" description="A few quick steps. Connecting Cloudflare lets the dashboard detect most of this for you." />
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <Step n={1} done title="Dashboard secured" description={i.auth_mode === "access" ? "Protected by Cloudflare Access." : "You're signed in with your admin password."} />

        <Step n={2} done={connected} title="Connect your Cloudflare account" description="Lets the dashboard list your sending domains and verified inboxes, and add inboxes for you. Optional — you can type them by hand instead.">
          {connected ? (
            <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <span>Connected{i.cloudflare.account_name ? ` · ${i.cloudflare.account_name}` : ""}</span>
              <Button asChild variant="link" size="sm" className="h-auto p-0"><Link to="/settings">Manage</Link></Button>
            </div>
          ) : <ConnectCloudflare source={i.cloudflare.token_source} />}
        </Step>

        <Step n={3} done={sendingDomains.length > 0} title="Onboard a sending domain" description="The address your mappings send from. Done once, in Cloudflare.">
          {sendingDomains.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">{sendingDomains.map((d) => <Badge key={d.name} variant="outline" className="gap-1 font-mono"><ShieldCheck className="size-3" />{d.name}</Badge>)}</div>
          ) : (
            <div className="space-y-3">
              <p className="text-muted-foreground">
                In Cloudflare go to <b>Compute → Email Service → Email Sending → Onboard Domain</b>, pick your domain and choose <i>Add records and onboard</i>. DNS usually takes 5–15 minutes.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm"><a href="https://dash.cloudflare.com/?to=/:account/email-service" target="_blank" rel="noreferrer">Open Email Service <ExternalLink /></a></Button>
                {connected ? <Recheck /> : <span className="self-center text-xs text-muted-foreground">Connect Cloudflare (step 2) to have this detected automatically.</span>}
              </div>
            </div>
          )}
        </Step>

        <Step n={4} done={verified.length > 0} title="Verify the inbox that receives messages" description="Cloudflare emails a confirmation link to the address. On the Free plan this is the only place mappings can deliver to.">
          {connected ? (
            <div className="space-y-3">
              {addresses.length > 0 && (
                <ul className="space-y-1.5">{addresses.map((a) => (
                  <li key={a.id} className="flex items-center gap-2">
                    <span className="font-medium">{a.email}</span>
                    {a.verified ? <Badge variant="outline" className="gap-1 text-emerald-600 dark:text-emerald-400"><ShieldCheck className="size-3" />verified</Badge> : <Badge variant="outline" className="gap-1"><Clock className="size-3" />waiting for you to click the link</Badge>}
                  </li>
                ))}</ul>
              )}
              <form className="flex max-w-md gap-2" onSubmit={async (e) => {
                e.preventDefault();
                const v = email.trim().toLowerCase();
                try { await add.mutateAsync(v); toast.success(`Verification email sent to ${v}`, { description: "Open it, click the link, then press “Check again”." }); setEmail(""); } catch (err) { toast.error((err as Error).message); }
              }}>
                <Input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                <Button type="submit" disabled={add.isPending}>{add.isPending ? <Loader2 className="animate-spin" /> : <MailPlus />} Send link</Button>
              </form>
              {verified.length === 0 && <Recheck />}
            </div>
          ) : (
            <p className="text-muted-foreground">Connect Cloudflare (step 2) to add and verify inboxes here, or do it in <b>Email Service → Email Routing → Destination addresses</b> and type the address when creating a mapping.</p>
          )}
        </Step>

        <Step n={5} done={hasMappings} title="Create your first mapping" description="Pick the sender and receiver, choose who may call it, and send a test.">
          <Button asChild><Link to={hasMappings ? "/" : "/mappings/new?first=1"}>{hasMappings ? "Go to overview" : "Create a mapping"} <ArrowRight /></Link></Button>
        </Step>
      </div>
    </>
  );
}
