import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { KeyRound, Loader2, PlugZap, Send, SlidersHorizontal, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionNav, type Section } from "@/components/section-nav";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { api, useApiMutation, useInstance, useSession } from "@/lib/api";
import { InvitesCard } from "@/components/invites-card";
import { ChangePasswordCard } from "@/components/change-password-card";
import { CloudflareConnect } from "@/components/cloudflare-connect";
import { ResendConnect } from "@/components/resend-connect";
import { PlanCard, VerifiedAddresses } from "@/components/cloudflare-account";
import { safeReturn } from "@/lib/nav";
import { Download } from "@/components/inbox/download";
import { useQueues } from "@/lib/queue";

function RetentionSetting({ days }: { days: number }) {
  const [value, setValue] = useState(String(days));
  useEffect(() => setValue(String(days)), [days]);
  const save = useApiMutation((d: number) => api("/settings", { method: "PUT", body: { default_retention_days: d } }), [["instance"]]);
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 3650;
  return (
    <form className="space-y-2" onSubmit={async (e) => {
      e.preventDefault();
      try { await save.mutateAsync(n); toast.success("Retention saved"); } catch (err) { toast.error((err as Error).message); }
    }}>
      <label className="text-sm font-medium" htmlFor="retention">Delete finished messages after (days)</label>
      <div className="flex max-w-xs gap-2">
        <Input id="retention" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!valid || save.isPending || n === days}>{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
      </div>
      <p className="text-xs text-muted-foreground">Use 0 to keep them forever. An inbox can override this in its own settings.</p>
    </form>
  );
}

function ExportEverything() {
  const inboxes = useQueues().data?.inboxes ?? [];
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Download</CardTitle><CardDescription>The messages and replies from all your inboxes. The file has no keys or secrets.</CardDescription></CardHeader>
      <CardContent><Download inboxes={inboxes} /></CardContent>
    </Card>
  );
}

type Tab = "general" | "access" | "invites" | "cloudflare" | "resend";

export default function SettingsPage() {
  const { data: session } = useSession();
  // Everything but your own password belongs to the instance, and so to its owner.
  if (!session?.owner) {
    return (
      <>
        <PageHeader title="Account settings" description={`Signed in as ${session?.email ?? ""}.`} />
        <div className="max-w-2xl"><ChangePasswordCard /></div>
      </>
    );
  }
  return <OwnerSettings cloud={session.app_mode === "cloud"} />;
}

function OwnerSettings({ cloud }: { cloud: boolean }) {
  const { data } = useInstance();
  const [params] = useSearchParams();
  const returnTo = safeReturn(params.get("return"));
  const i = data?.instance;
  if (!i) return <Skeleton className="h-96" />;
  const sections: (Section & { value: Tab })[] = [
    { value: "general", title: "General", icon: SlidersHorizontal },
    { value: "access", title: "Dashboard access", icon: KeyRound },
    ...(cloud && i.auth_mode !== "access" ? [{ value: "invites" as const, title: "Invites", icon: UserPlus }] : []),
    { value: "cloudflare", title: "Cloudflare", icon: PlugZap },
    { value: "resend", title: "Resend", icon: Send },
  ];
  const tab: Tab = sections.find((s) => s.value === params.get("tab"))?.value ?? "general";
  return (
    <>
      <PageHeader title="Account settings" description={`Applies to the whole TicketBoard instance (v${data?.version}). Each inbox has its own settings.`} />
      <div className="grid gap-6 md:grid-cols-[13rem_minmax(0,1fr)]">
        <SectionNav label="Settings sections" param="tab" current={tab} sections={sections} />

        {/* Every section is a stack of cards: a title, one line saying what it does, then the controls. */}
        <div className="min-w-0 max-w-2xl space-y-4">
          {tab === "general" && (
            <>
              <Card>
                <CardHeader><CardTitle className="text-base">Message retention</CardTitle><CardDescription>How long done and failed messages are kept. Unread and claimed ones are never deleted.</CardDescription></CardHeader>
                <CardContent><RetentionSetting days={i.default_retention_days} /></CardContent>
              </Card>
              <ExportEverything />
            </>
          )}

          {tab === "access" && (i.auth_mode === "access" ? (
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2 text-base">Sign-in <Badge>Cloudflare Access</Badge></CardTitle><CardDescription>This dashboard is protected by Cloudflare Access, so password sign-in is turned off.</CardDescription></CardHeader>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader><CardTitle className="flex items-center gap-2 text-base">Sign-in <Badge variant="secondary">{cloud ? "Accounts, invite only" : "One account"}</Badge></CardTitle><CardDescription>{cloud ? "You own this instance. Everyone you invite gets their own inboxes and can't see yours." : "You sign in with your email and password. For single sign-on, put the dashboard behind Cloudflare Access (see “Zero Trust” in the README)."}</CardDescription></CardHeader>
              </Card>
              <ChangePasswordCard />
            </>
          ))}

          {tab === "invites" && <InvitesCard />}

          {tab === "cloudflare" && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">Cloudflare connection <Badge variant="outline" className="font-normal">optional</Badge></CardTitle>
                  <CardDescription>Only needed for email copies. It lets TicketBoard see your domains, send from one of them, and verify the addresses that receive copies. Inboxes work without it.</CardDescription>
                </CardHeader>
                <CardContent><CloudflareConnect returnTo={returnTo} /></CardContent>
              </Card>
              {i.cloudflare.token_configured && <><PlanCard /><VerifiedAddresses /></>}
            </>
          )}

          {tab === "resend" && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">Resend connection <Badge variant="outline" className="font-normal">optional</Badge></CardTitle>
                <CardDescription>An alternative way to send email copies. Resend sends to any address from a domain you've verified with them, so there are no addresses to verify one by one.</CardDescription>
              </CardHeader>
              <CardContent><ResendConnect returnTo={returnTo} /></CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
