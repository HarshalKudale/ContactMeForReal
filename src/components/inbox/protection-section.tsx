import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { TagInput } from "@/components/tag-input";
import { request, useApiMutation } from "@/lib/api";
import { QUEUE_KEYS } from "@/lib/queue";
import { DEFAULT_FILTERS, type Filters, type Inbox } from "@shared/types";

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

/** One entry per line. Keeps what is typed, so a new line can be started. */
function Lines({ id, label, value, onChange, placeholder }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [text, setText] = useState(value.join("\n"));
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea id={id} rows={2} placeholder={placeholder} value={text} onChange={(e) => { setText(e.target.value); onChange(lines(e.target.value)); }} />
    </Field>
  );
}

export function ProtectionSection({ inbox }: { inbox: Inbox }) {
  const [origins, setOrigins] = useState(inbox.allowed_origins);
  const [honeypot, setHoneypot] = useState(inbox.honeypot_field);
  const [turnstile, setTurnstile] = useState("");
  const [daily, setDaily] = useState(inbox.daily_limit ? String(inbox.daily_limit) : "");
  const [filters, setFilters] = useState<Filters>(inbox.filters);
  const patch = (p: Partial<Filters>) => setFilters((f) => ({ ...f, ...p }));
  const save = useApiMutation((body: object) => request(`/api/inboxes/${inbox.id}`, { method: "PATCH", body }), QUEUE_KEYS);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await save.mutateAsync({
        allowed_origins: origins, honeypot_field: honeypot, daily_limit: Number(daily || 0), filters,
        ...(turnstile.trim() ? { turnstile_secret: turnstile.trim() } : {}),
      });
      setTurnstile("");
      toast.success("Protection saved");
    } catch (err) { toast.error((err as Error).message); }
  };

  return (
    <form className="space-y-4" onSubmit={submit}>
      <p className="text-muted-foreground">Applies to messages sent with the ingest key, the one that can sit in a public page. Agents are not affected. Rejected messages are not kept.</p>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="origins">Allowed websites</FieldLabel>
          <TagInput id="origins" value={origins} onChange={setOrigins} max={25} placeholder="https://example.com, then Enter"
            validate={(v) => (/^https?:\/\/(\*\.)?[A-Za-z0-9.-]+(:\d+)?\/?$/.test(v) ? null : "Use scheme and host, e.g. https://example.com or https://*.example.com")} />
          <FieldDescription>Lets these sites send with JavaScript, and refuses other sites. Empty: no restriction, but only plain HTML forms work from a browser.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="honeypot">Spam trap field</FieldLabel>
          <Input id="honeypot" value={honeypot} onChange={(e) => setHoneypot(e.target.value.replace(/\s/g, ""))} />
          <FieldDescription>A hidden field only bots fill in. Those messages are dropped.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="turnstile">Cloudflare Turnstile secret</FieldLabel>
          <Input id="turnstile" type="password" autoComplete="off" value={turnstile} onChange={(e) => setTurnstile(e.target.value)} placeholder={inbox.turnstile_set ? "A secret is set. Paste to replace it." : "Optional"} maxLength={200} />
          {inbox.turnstile_set && (
            <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => save.mutate({ turnstile_secret: "" }, { onSuccess: () => toast.success("Turnstile removed"), onError: (e) => toast.error(e.message) })}>Remove Turnstile</Button>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="daily">Messages per day</FieldLabel>
          <Input id="daily" type="number" min={0} value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="No limit" />
        </Field>
      </FieldGroup>

      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer font-medium">Content filters</summary>
        <FieldGroup className="pt-4">
          <Field>
            <FieldLabel htmlFor="required">Required fields</FieldLabel>
            <TagInput id="required" value={filters.requiredFields} onChange={(v) => patch({ requiredFields: v })} placeholder="email, message" />
          </Field>
          <Field>
            <FieldLabel htmlFor="only">Only keep these fields</FieldLabel>
            <TagInput id="only" value={filters.allowedFields} onChange={(v) => patch({ allowedFields: v })} placeholder="Empty: keep all" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="maxlen">Longest field (characters)</FieldLabel>
              <Input id="maxlen" type="number" min={1} max={DEFAULT_FILTERS.maxFieldLength} placeholder="No limit" value={filters.maxFieldLength === DEFAULT_FILTERS.maxFieldLength ? "" : filters.maxFieldLength}
                onChange={(e) => patch({ maxFieldLength: Number(e.target.value) || DEFAULT_FILTERS.maxFieldLength })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="maxlinks">Most links in a message</FieldLabel>
              <Input id="maxlinks" type="number" min={0} placeholder="No limit" value={filters.maxLinks ?? ""} onChange={(e) => patch({ maxLinks: e.target.value === "" ? null : Number(e.target.value) })} />
            </Field>
          </div>
          <Lines id="keywords" label="Blocked words" value={filters.blockedKeywords} onChange={(v) => patch({ blockedKeywords: v })} placeholder="One per line" />
          <Lines id="blocked-domains" label="Blocked email domains" value={filters.blockedEmailDomains} onChange={(v) => patch({ blockedEmailDomains: v })} placeholder="mailinator.com" />
          <Lines id="allowed-domains" label="Only these email domains" value={filters.allowedEmailDomains} onChange={(v) => patch({ allowedEmailDomains: v })} placeholder="Empty: any domain" />
          <Lines id="blocked-ips" label="Blocked IP addresses" value={filters.blockedIps} onChange={(v) => patch({ blockedIps: v })} placeholder="One per line" />
          <label className="flex items-center justify-between gap-4">Remove HTML tags<Switch checked={filters.stripHtml} onCheckedChange={(v) => patch({ stripHtml: v })} /></label>
          <label className="flex items-center justify-between gap-4"><span>Require a valid <code>email</code> field</span><Switch checked={filters.requireValidReplyTo} onCheckedChange={(v) => patch({ requireValidReplyTo: v })} /></label>
        </FieldGroup>
      </details>
      <Button type="submit" disabled={save.isPending}>Save protection</Button>
    </form>
  );
}
