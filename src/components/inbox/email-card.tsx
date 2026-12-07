import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Clock, ExternalLink, Loader2, MailCheck, MailPlus, RefreshCw, Send, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { SenderSetupRow } from "@/components/cloudflare-prereqs";
import { ConfigureProvider } from "@/components/configure-provider";
import { MatchRulesEditor } from "@/components/match-rules";
import { api, fmtTime, request, useApiMutation, useDestinations, useDomains, useInstance, useResendDomains } from "@/lib/api";
import { QUEUE_KEYS } from "@/lib/queue";
import { cn } from "@/lib/utils";
import type { ForwardProvider, Inbox, MatchRule } from "@shared/types";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = 10;

const PROVIDERS: { value: ForwardProvider; title: string; text: string }[] = [
  { value: "cloudflare", title: "Cloudflare Email", text: "Sends from a domain on your Cloudflare account." },
  { value: "resend", title: "Resend", text: "Sends from a domain verified in Resend, to any address." },
];

type Recipients = { to: string[]; setTo: (to: string[]) => void };

function useAdd({ to, setTo }: Recipients) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const email = raw.trim().toLowerCase();
    if (!email) return;
    if (!EMAIL.test(email)) return void toast.error("Enter a valid email address");
    if (!to.includes(email)) {
      if (to.length >= MAX) return void toast.error(`At most ${MAX} addresses`);
      setTo([...to, email]);
    }
    setDraft("");
  };
  const input = (
    <>
      <Input id="email-to" type="email" placeholder={to.length ? "Add another address" : "you@gmail.com"} value={draft}
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(draft); } }} />
      <Button type="button" variant="secondary" disabled={!draft} onClick={() => add(draft)}><MailPlus /> Add</Button>
    </>
  );
  return { add, input };
}

const Remove = ({ email, to, setTo }: Recipients & { email: string }) => (
  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${email}`} onClick={() => setTo(to.filter((x) => x !== email))}><X /></Button>
);

/** Resend: any address works, so "To" is just a list. */
function ResendTo({ to, setTo }: Recipients) {
  const { input } = useAdd({ to, setTo });
  return (
    <Field>
      <FieldLabel htmlFor="email-to">Send copies to</FieldLabel>
      {to.length > 0 && (
        <ul className="space-y-2">
          {to.map((email) => (
            <li key={email} className="flex items-center gap-2 rounded-lg border p-2 pl-3">
              <span className="min-w-0 flex-1 truncate font-medium">{email}</span>
              <Remove email={email} to={to} setTo={setTo} />
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">{input}</div>
      <FieldDescription>Up to {MAX} addresses.</FieldDescription>
    </Field>
  );
}

/** Cloudflare: Free accounts can only send to verified addresses, so each new one gets a Verify step. */
function CloudflareTo({ to, setTo }: Recipients) {
  const { data: instance } = useInstance();
  const dest = useDestinations();
  const { add, input } = useAdd({ to, setTo });
  const verify = useApiMutation((email: string) => api("/cloudflare/destinations", { method: "POST", body: { email } }), [["destinations"]]);
  const needsVerifying = (instance?.instance.forwarding.plan ?? "free") === "free";
  const known = dest.data?.addresses ?? [];
  const statusOf = (email: string) => {
    const a = known.find((x) => x.email === email);
    return a ? (a.verified ? "verified" : "pending") : "unknown";
  };
  const picks = known.filter((a) => a.verified && !to.includes(a.email));
  const sendLink = (email: string) =>
    verify.mutate(email, {
      onSuccess: () => toast.success(`Verification link sent to ${email}`, { description: "Open it, then press “Check again”." }),
      onError: (e) => toast.error(e.message),
    });

  return (
    <Field>
      <FieldLabel htmlFor="email-to">Send copies to</FieldLabel>
      {to.length > 0 && (
        <ul className="space-y-2">
          {to.map((email) => {
            const status = needsVerifying ? statusOf(email) : null;
            return (
              <li key={email} className={cn("flex flex-wrap items-center gap-2 rounded-lg border p-2 pl-3", status === "pending" && "border-dashed")}>
                <span className="min-w-0 flex-1 truncate font-medium">{email}</span>
                {status === "verified" && <Badge variant="outline" className="gap-1"><ShieldCheck className="size-3" />verified</Badge>}
                {status === "pending" && <Badge variant="outline" className="gap-1"><Clock className="size-3" />link sent, waiting</Badge>}
                {(status === "pending" || status === "unknown") && (
                  <Button type="button" size="sm" variant="outline" disabled={verify.isPending} onClick={() => sendLink(email)}>{status === "pending" ? "Send again" : "Verify"}</Button>
                )}
                <Remove email={email} to={to} setTo={setTo} />
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex gap-2">
        {input}
        {needsVerifying && to.some((e) => statusOf(e) !== "verified") && (
          <Button type="button" variant="outline" onClick={() => dest.refetch()} disabled={dest.isFetching}><RefreshCw className={cn(dest.isFetching && "animate-spin")} /> Check again</Button>
        )}
      </div>
      {picks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <MailCheck className="size-3.5" /><span>Your verified addresses:</span>
          {picks.map((a) => <button key={a.id} type="button" className="rounded-md border bg-muted px-2 py-0.5 font-medium text-foreground hover:bg-accent" onClick={() => add(a.email)}>+ {a.email}</button>)}
        </div>
      )}
      <FieldDescription>{needsVerifying ? "On the Free plan, Cloudflare only sends to verified addresses." : `Up to ${MAX} addresses.`}</FieldDescription>
    </Field>
  );
}

const OTHER = "__other__";

/** Where copies come from: a domain the chosen provider can send from, and the part before the @. */
function From({ provider, local, setLocal, domain, setDomain }: {
  provider: ForwardProvider; local: string; setLocal: (v: string) => void; domain: string; setDomain: (v: string) => void;
}) {
  const cf = useDomains();
  const rs = useResendDomains();
  const [typing, setTyping] = useState(false);
  const resend = provider === "resend";
  const ready = resend ? (rs.data?.domains.filter((d) => d.verified).map((d) => d.name) ?? []) : (cf.data?.domains.filter((d) => d.enabled).map((d) => d.name) ?? []);
  const others = resend ? (rs.data?.domains.filter((d) => !d.verified).map((d) => d.name) ?? []) : (cf.data?.zones ?? []).filter((z) => !ready.includes(z));
  const options = [...ready, ...others];
  const loading = resend ? rs.isLoading : cf.isLoading;
  const listed = options.length > 0;
  const showInput = !listed || typing || (!!domain && !options.includes(domain));
  const unverified = resend && !!domain && !!rs.data?.domains_readable && !ready.includes(domain);

  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="email-domain">From domain</FieldLabel>
        {loading ? <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading your domains…</p> : (
          <>
            {listed && (
              <Select value={showInput ? OTHER : domain} onValueChange={(v) => { setTyping(v === OTHER); setDomain(v === OTHER ? "" : v); }}>
                <SelectTrigger id="email-domain"><SelectValue placeholder="Choose a domain" /></SelectTrigger>
                <SelectContent>
                  {ready.length > 0 && <SelectGroup><SelectLabel>Ready to send</SelectLabel>{ready.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectGroup>}
                  {others.length > 0 && <SelectGroup><SelectLabel>{resend ? "Not verified yet" : "Your domains"}</SelectLabel>{others.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectGroup>}
                  <SelectItem value={OTHER}>Another domain…</SelectItem>
                </SelectContent>
              </Select>
            )}
            {showInput && <Input id={listed ? undefined : "email-domain"} placeholder="example.com" value={domain} onChange={(e) => setDomain(e.target.value.trim().toLowerCase().replace(/^@/, ""))} />}
          </>
        )}
      </Field>
      <Field>
        <FieldLabel htmlFor="email-local">Sender address</FieldLabel>
        <InputGroup>
          <InputGroupInput id="email-local" value={local} onChange={(e) => setLocal(e.target.value.replace(/[^A-Za-z0-9._+-]/g, ""))} />
          <InputGroupAddon align="inline-end"><InputGroupText>@{domain || "your-domain"}</InputGroupText></InputGroupAddon>
        </InputGroup>
      </Field>
      {!resend && <SenderSetupRow domain={domain} />}
      {unverified && (
        <p className="rounded-lg border p-3">
          <b>{domain}</b> isn't verified in Resend yet. <a className="inline-flex items-center gap-1 underline underline-offset-2" href="https://resend.com/domains" target="_blank" rel="noreferrer">Verify it <ExternalLink className="size-3" /></a>
        </p>
      )}
    </FieldGroup>
  );
}

/** An email copy of each new message. The owner's, because it sends through the owner's Cloudflare or Resend account. */
export function EmailCard({ inbox }: { inbox: Inbox }) {
  const { data: instance } = useInstance();
  const [params] = useSearchParams();
  const wanted = params.get("provider"); // back from connecting a provider
  // Having left to connect a provider, you were switching copies on.
  const [enabled, setEnabled] = useState(inbox.email_enabled || wanted !== null);
  const [provider, setProvider] = useState<ForwardProvider>(wanted === "resend" || wanted === "cloudflare" ? wanted : inbox.email_provider);
  const [to, setTo] = useState(inbox.email_to);
  const [local, setLocal] = useState(inbox.email_from.split("@")[0] || "inbox");
  const [domain, setDomain] = useState(inbox.email_from.split("@")[1] ?? "");
  const [rules, setRules] = useState<MatchRule[]>(inbox.email_rules);
  const save = useApiMutation((body: object) => request(`/api/inboxes/${inbox.id}`, { method: "PATCH", body }), QUEUE_KEYS);
  const test = useApiMutation(() => request(`/api/inboxes/${inbox.id}/email/test`, { method: "POST" }), QUEUE_KEYS);
  const connected = !!instance && (provider === "resend" ? instance.instance.resend.configured : instance.instance.cloudflare.token_configured);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = enabled
      ? { email_enabled: true, email_provider: provider, email_to: to, email_from: local && domain ? `${local}@${domain}` : "", email_rules: rules }
      : { email_enabled: false };
    try { await save.mutateAsync(body); toast.success(enabled ? "Email copies saved" : "Email copies are off"); } catch (err) { toast.error((err as Error).message); }
  };

  return (
    <form className="space-y-4" onSubmit={submit}>
      <label className="flex items-center justify-between gap-4">
        <span><span className="block font-medium">Email a copy</span><span className="block text-xs text-muted-foreground">Sends each new message to your address.</span></span>
        <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Email a copy of each message" />
      </label>
      {enabled && instance && (
        <FieldGroup>
          <Field>
            <FieldLabel>Send with</FieldLabel>
            <RadioGroup value={provider} onValueChange={(v) => setProvider(v as ForwardProvider)} className="grid gap-3 sm:grid-cols-2">
              {PROVIDERS.map((p) => (
                <label key={p.value} htmlFor={`provider-${p.value}`} className={cn("flex cursor-pointer gap-3 rounded-lg border p-3", provider === p.value ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
                  <RadioGroupItem value={p.value} id={`provider-${p.value}`} className="mt-1" />
                  <span><span className="block font-medium">{p.title}</span><span className="block text-xs text-muted-foreground">{p.text}</span></span>
                </label>
              ))}
            </RadioGroup>
          </Field>
          {!connected ? <ConfigureProvider provider={provider} /> : (
            <>
              <From provider={provider} local={local} setLocal={setLocal} domain={domain} setDomain={setDomain} />
              {provider === "cloudflare" ? <CloudflareTo to={to} setTo={setTo} /> : <ResendTo to={to} setTo={setTo} />}
              <Field>
                <FieldLabel>Only when</FieldLabel>
                <MatchRulesEditor rules={rules} onChange={setRules} label="Email a copy only when" />
              </Field>
            </>
          )}
        </FieldGroup>
      )}
      {inbox.email_enabled && inbox.email_last_at && (
        <p className={inbox.email_last_status === "failed" ? "text-destructive" : "text-muted-foreground"}>
          Last email {fmtTime(inbox.email_last_at)}: {inbox.email_last_status === "failed" ? inbox.email_last_error : "sent"}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={save.isPending}>Save email</Button>
        {inbox.email_enabled && (
          <Button type="button" variant="outline" disabled={test.isPending} onClick={() => test.mutate(undefined as never, { onSuccess: () => toast.success("Test email sent"), onError: (e) => toast.error(e.message) })}>
            {test.isPending ? <Loader2 className="animate-spin" /> : <Send />} Send test
          </Button>
        )}
      </div>
    </form>
  );
}
