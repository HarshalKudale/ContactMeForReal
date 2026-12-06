import { useState } from "react";
import { Clock, Loader2, MailCheck, MailPlus, RefreshCw, Send, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { ConfigureCloudflare } from "@/components/configure-cloudflare";
import { SenderSetupRow } from "@/components/cloudflare-prereqs";
import { SenderSection, senderEmail, type Draft } from "@/components/inbox-form";
import { api, useApiMutation, useDestinations, useInstance } from "@/lib/api";
import { cn } from "@/lib/utils";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = 10;

/**
 * What stops these email-copy settings from being saved, as a sentence for the save bar, or null when they're fine.
 * `saved` is the recipient list already stored, since addresses that were accepted before are never re-checked.
 */
export function useEmailProblem(d: Draft, saved: { enabled: boolean; to: string[] }): string | null {
  const { data: instance } = useInstance();
  const dest = useDestinations();
  if (!d.forward_enabled) return null;
  if (!instance?.instance.cloudflare.token_configured) return null; // nothing here can be edited; the server accepts what's already saved
  if (d.forward_to.length === 0) return "Add the address that should get the copies.";
  if (!senderEmail(d) || !EMAIL.test(senderEmail(d))) return "Choose the domain and sender address the copies come from.";
  if (instance.instance.forwarding.plan === "free") {
    const verified = new Set((dest.data?.addresses ?? []).filter((a) => a.verified).map((a) => a.email));
    const waiting = d.forward_to.filter((e) => !verified.has(e) && !(saved.enabled && saved.to.includes(e)));
    if (waiting.length) return `${waiting.join(", ")} must be verified before it can get copies.`;
  }
  return null;
}

/**
 * Optional email copies for one inbox. The inbox itself always keeps every message; this only also emails each one.
 * Nothing here works without a Cloudflare connection (the domain copies are sent from comes from the account), so without
 * one the whole section is a "Configure Cloudflare" card.
 */
export function EmailCopies({ d, set }: { d: Draft; set: (patch: Partial<Draft>) => void }) {
  const { data: instance } = useInstance();
  const dest = useDestinations();
  const [draft, setDraft] = useState("");
  const verify = useApiMutation((email: string) => api("/cloudflare/destinations", { method: "POST", body: { email } }), [["destinations"]]);
  const [sending, setSending] = useState<string | null>(null);

  const cfOn = !!instance?.instance.cloudflare.token_configured;
  const needsVerifying = (instance?.instance.forwarding.plan ?? "free") === "free";

  if (!instance) return null;

  if (!cfOn) {
    return (
      <div className="space-y-4">
        {d.forward_enabled && d.forward_to.length > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
            <span className="min-w-0"><span className="font-medium">Copies are on</span> <span className="text-muted-foreground">· {d.forward_to.join(", ")}. They keep being sent.</span></span>
            <Button variant="outline" size="sm" onClick={() => set({ forward_enabled: false })}>Turn off</Button>
          </div>
        )}
        <ConfigureCloudflare title="Configure Cloudflare" note="Requires a domain. Email copies are sent from one of your Cloudflare domains." />
      </div>
    );
  }

  const known = dest.data?.addresses ?? [];
  const statusOf = (email: string) => {
    const a = known.find((x) => x.email === email);
    return a ? (a.verified ? "verified" : "pending") : "unknown";
  };
  const picks = known.filter((a) => a.verified && !d.forward_to.includes(a.email));

  const addRecipient = (raw: string) => {
    const email = raw.trim().toLowerCase();
    if (!email) return;
    if (!EMAIL.test(email)) return void toast.error("Enter a valid email address");
    if (d.forward_to.includes(email)) return setDraft("");
    if (d.forward_to.length >= MAX) return void toast.error(`At most ${MAX} addresses`);
    set({ forward_to: [...d.forward_to, email] });
    setDraft("");
  };
  const sendLink = async (email: string) => {
    setSending(email);
    try {
      await verify.mutateAsync(email);
      toast.success(`Verification link sent to ${email}`, { description: "Open it, then press “Check again”." });
    } catch (e) { toast.error((e as Error).message); }
    finally { setSending(null); }
  };

  return (
    <FieldGroup>
      <label className="flex items-start justify-between gap-4 rounded-lg border p-3">
        <span className="space-y-0.5">
          <span className="block text-sm font-medium">Also email me a copy</span>
          <span className="block text-xs text-muted-foreground">Every message always lands in this inbox. Turn this on to also email each one.</span>
        </span>
        <Switch checked={d.forward_enabled} onCheckedChange={(v) => set({ forward_enabled: v })} aria-label="Email a copy of every message" />
      </label>

      {d.forward_enabled && (
        <>
          <section className="space-y-3 rounded-lg border p-4" aria-label="From">
            <h3 className="text-sm font-semibold">From</h3>
            <SenderSection d={d} set={set} />
            <SenderSetupRow domain={d.sender_domain} />
          </section>

          <section className="space-y-3 rounded-lg border p-4" aria-label="To">
            <h3 className="text-sm font-semibold">To</h3>
            <Field>
              <FieldLabel htmlFor="forward-add">Send copies to</FieldLabel>
              {d.forward_to.length > 0 && (
                <ul className="space-y-2">
                  {d.forward_to.map((email) => {
                    const st = needsVerifying ? statusOf(email) : null;
                    return (
                      <li key={email} data-recipient={email} data-status={st ?? "paid"} className={cn("flex flex-wrap items-center gap-2 rounded-lg border p-2.5 pl-3 text-sm", st === "pending" && "border-dashed")}>
                        <span className="min-w-0 flex-1 truncate font-medium">{email}</span>
                        {st === "verified" && <Badge variant="outline" className="gap-1 text-emerald-600 dark:text-emerald-400"><ShieldCheck className="size-3" />verified</Badge>}
                        {st === "pending" && <><Badge variant="outline" className="gap-1"><Clock className="size-3" />link sent, waiting</Badge>
                          <Button type="button" variant="ghost" size="sm" disabled={sending === email} onClick={() => void sendLink(email)}>Send again</Button></>}
                        {st === "unknown" && <><span className="text-xs text-amber-600 dark:text-amber-400">Email needs to be verified</span>
                          <Button type="button" size="sm" variant="outline" disabled={sending === email} onClick={() => void sendLink(email)}>{sending === email ? <Loader2 className="animate-spin" /> : <Send />} Verify</Button></>}
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${email}`} onClick={() => set({ forward_to: d.forward_to.filter((x) => x !== email) })}><X /></Button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="flex gap-2">
                <Input id="forward-add" type="email" placeholder={d.forward_to.length ? "Add another address" : "you@gmail.com"} value={draft}
                  onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addRecipient(draft); } }} />
                <Button type="button" variant="secondary" disabled={!draft} onClick={() => addRecipient(draft)}><MailPlus /> Add</Button>
                {needsVerifying && d.forward_to.some((e) => statusOf(e) !== "verified") && (
                  <Button type="button" variant="outline" onClick={() => dest.refetch()} disabled={dest.isFetching}><RefreshCw className={cn(dest.isFetching && "animate-spin")} /> Check again</Button>
                )}
              </div>
              {picks.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <MailCheck className="size-3.5" /><span>Your verified addresses:</span>
                  {picks.map((a) => <button key={a.id} type="button" className="rounded-md border bg-muted px-2 py-0.5 font-medium text-foreground hover:bg-accent" onClick={() => addRecipient(a.email)}>+ {a.email}</button>)}
                </div>
              )}
              <FieldDescription>
                {needsVerifying
                  ? <>On the Free plan, Cloudflare only sends to verified addresses: add one, press <b>Verify</b>, and open the link Cloudflare emails it.</>
                  : "Workers Paid: copies can go to any address. Up to 10."}
              </FieldDescription>
            </Field>
          </section>
        </>
      )}
      {!d.forward_enabled && d.forward_to.length === 0 && <p className="flex items-center gap-2 text-xs text-muted-foreground">Off: messages stay in this inbox only.</p>}
    </FieldGroup>
  );
}
