import { useState } from "react";
import { AlertTriangle, ExternalLink, Globe, KeyRound, ShieldCheck, Loader2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { TagInput } from "@/components/tag-input";
import { useDomains } from "@/lib/api";
import { DEFAULT_FILTERS, type Filters, type Mapping, type MappingMode } from "@shared/types";
import { cn } from "@/lib/utils";

export interface Draft {
  name: string; slug: string; description: string; mode: MappingMode;
  sender_local: string; sender_domain: string; sender_name: string;
  receiver_email: string;
  subject_template: string; reply_to_field: string;
  allowed_origins: string[]; honeypot_field: string; turnstile_secret: string;
  filters: Filters;
  rate_limit_max: string; rate_limit_window: string; daily_limit: string; retention_days: string;
}

export const emptyDraft = (): Draft => ({
  name: "", slug: "", description: "", mode: "browser",
  sender_local: "contact", sender_domain: "", sender_name: "",
  receiver_email: "",
  subject_template: "[{{mapping}}] New message from {{name}}", reply_to_field: "email",
  allowed_origins: [], honeypot_field: "website", turnstile_secret: "",
  filters: { ...DEFAULT_FILTERS, requiredFields: ["email", "message"] },
  rate_limit_max: "5", rate_limit_window: "60", daily_limit: "200", retention_days: "",
});

export function mappingToDraft(m: Mapping): Draft {
  const [local, ...rest] = m.sender_email.split("@");
  return {
    name: m.name, slug: m.slug, description: m.description, mode: m.mode,
    sender_local: local, sender_domain: rest.join("@"), sender_name: m.sender_name,
    receiver_email: m.receiver_email, subject_template: m.subject_template, reply_to_field: m.reply_to_field,
    allowed_origins: m.allowed_origins, honeypot_field: m.honeypot_field, turnstile_secret: m.turnstile_secret,
    filters: m.filters, rate_limit_max: String(m.rate_limit_max), rate_limit_window: String(m.rate_limit_window),
    daily_limit: String(m.daily_limit), retention_days: m.retention_days === null ? "" : String(m.retention_days),
  };
}

export const senderEmail = (d: Draft) => `${d.sender_local.trim().toLowerCase()}@${d.sender_domain.trim().toLowerCase()}`;

export function draftToBody(d: Draft) {
  return {
    name: d.name.trim(), slug: d.slug.trim(), description: d.description.trim(), mode: d.mode,
    sender_email: senderEmail(d), sender_name: d.sender_name.trim(), receiver_email: d.receiver_email.trim().toLowerCase(),
    subject_template: d.subject_template, reply_to_field: d.reply_to_field.trim(),
    allowed_origins: d.mode === "browser" ? d.allowed_origins : [],
    honeypot_field: d.mode === "browser" ? d.honeypot_field.trim() : "",
    turnstile_secret: d.mode === "browser" ? d.turnstile_secret : "",
    filters: d.filters,
    rate_limit_max: Number(d.rate_limit_max), rate_limit_window: Number(d.rate_limit_window), daily_limit: Number(d.daily_limit),
    retention_days: d.retention_days.trim() === "" ? null : Number(d.retention_days),
  };
}

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);

type SectionProps = { d: Draft; set: (patch: Partial<Draft>) => void };

// ---- sections -----------------------------------------------------------------------------

export function BasicsSection({ d, set, slugLocked, modeLocked }: SectionProps & { slugLocked?: boolean; modeLocked?: boolean }) {
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="name">Name</FieldLabel>
        <Input id="name" placeholder="Website contact form" value={d.name} onChange={(e) => set({ name: e.target.value, ...(slugLocked ? {} : { slug: slugify(e.target.value) }) })} />
      </Field>
      <Field>
        <FieldLabel htmlFor="slug">Endpoint slug</FieldLabel>
        <InputGroup>
          <InputGroupAddon><InputGroupText>/v1/send/</InputGroupText></InputGroupAddon>
          <InputGroupInput id="slug" value={d.slug} onChange={(e) => set({ slug: slugify(e.target.value) })} />
        </InputGroup>
        <FieldDescription>Part of the URL your form posts to. Changing it later breaks existing integrations.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="description">Description <span className="text-muted-foreground">(optional)</span></FieldLabel>
        <Input id="description" placeholder="Contact form on example.com" value={d.description} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <Field>
        <FieldLabel>Who calls this mapping?</FieldLabel>
        <RadioGroup value={d.mode} onValueChange={(v) => set({ mode: v as MappingMode, rate_limit_max: v === "server" ? "60" : "5" })} className="grid gap-3 sm:grid-cols-2" disabled={modeLocked}>
          {([
            ["browser", Globe, "Browsers (public form)", "A static site or SPA posts directly. Protected by an origin allow-list, honeypot, rate limits and optional Turnstile."],
            ["server", KeyRound, "Your backend", "A server you control calls it with a secret API key. Nothing to copy out of dev tools."],
          ] as const).map(([v, Icon, title, text]) => (
            <label key={v} htmlFor={`mode-${v}`} className={cn("flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors", d.mode === v ? "border-primary bg-primary/5" : "hover:bg-muted/50", modeLocked && "cursor-not-allowed opacity-70")}>
              <RadioGroupItem value={v} id={`mode-${v}`} className="mt-1" />
              <div className="space-y-1"><div className="flex items-center gap-1.5 text-sm font-medium"><Icon className="size-4" />{title}</div><p className="text-xs text-muted-foreground">{text}</p></div>
            </label>
          ))}
        </RadioGroup>
        {modeLocked ? <FieldDescription>The mode can't be changed after creation — create a new mapping instead.</FieldDescription> : null}
      </Field>
    </FieldGroup>
  );
}

const OTHER = "__other__";

export function SenderSection({ d, set }: SectionProps) {
  const { data, isLoading } = useDomains();
  const domains = data?.domains.filter((x) => x.enabled) ?? [];
  // Zones we couldn't confirm are onboarded (e.g. apex domains may not be listed): still selectable, the test email decides.
  const unconfirmed = (data?.zones ?? []).filter((z) => !domains.some((x) => x.name === z));
  const options = [...domains.map((x) => x.name), ...unconfirmed];
  const known = options.includes(d.sender_domain);
  const [manual, setManual] = useState(false);
  const showManual = manual || !data?.configured || (!isLoading && options.length === 0) || (!!d.sender_domain && !known);

  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="sender-domain">Sending domain</FieldLabel>
        {isLoading ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading your domains…</div> : (
          <>
            {data?.configured && options.length > 0 && (
              <Select value={showManual && !known ? OTHER : d.sender_domain} onValueChange={(v) => { if (v === OTHER) { setManual(true); set({ sender_domain: "" }); } else { setManual(false); set({ sender_domain: v }); } }}>
                <SelectTrigger id="sender-domain"><SelectValue placeholder="Choose a domain" /></SelectTrigger>
                <SelectContent>
                  {domains.length > 0 && <SelectGroup><SelectLabel>Onboarded to Email Sending</SelectLabel>{domains.map((x) => <SelectItem key={x.name} value={x.name}>{x.name}</SelectItem>)}</SelectGroup>}
                  {unconfirmed.length > 0 && <SelectGroup><SelectLabel>Your zones (not confirmed for sending)</SelectLabel>{unconfirmed.map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}</SelectGroup>}
                  <SelectItem value={OTHER}>Other (type it)…</SelectItem>
                </SelectContent>
              </Select>
            )}
            {showManual && <Input id={options.length ? undefined : "sender-domain"} placeholder="example.com" value={d.sender_domain} onChange={(e) => set({ sender_domain: e.target.value.trim().toLowerCase() })} className="mt-2" />}
          </>
        )}
        {!isLoading && data?.configured && (
          <Alert className="mt-2"><AlertTriangle /><AlertTitle>{domains.length === 0 ? "No domain is confirmed for Email Sending yet" : "Domain not listed?"}</AlertTitle>
            <AlertDescription>The sender domain must be onboarded under Compute → Email Service → Email Sending. If yours isn't listed, pick or type it anyway — the test email in the last step confirms it works.{" "}
              <a className="inline-flex items-center gap-0.5 underline" href="https://dash.cloudflare.com/?to=/:account/email-service/sending" target="_blank" rel="noreferrer">Open Cloudflare <ExternalLink className="size-3" /></a></AlertDescription></Alert>
        )}
        {!isLoading && !data?.configured && <FieldDescription>Cloudflare isn't connected (Settings) — type the domain you onboarded to Email Sending.</FieldDescription>}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="sender-local">Sender address</FieldLabel>
          <InputGroup>
            <InputGroupInput id="sender-local" value={d.sender_local} onChange={(e) => set({ sender_local: e.target.value.replace(/[^A-Za-z0-9._+-]/g, "") })} />
            <InputGroupAddon align="inline-end"><InputGroupText>@{d.sender_domain || "domain"}</InputGroupText></InputGroupAddon>
          </InputGroup>
        </Field>
        <Field>
          <FieldLabel htmlFor="sender-name">Display name</FieldLabel>
          <Input id="sender-name" placeholder={d.name || "Website contact"} value={d.sender_name} onChange={(e) => set({ sender_name: e.target.value })} />
        </Field>
      </div>
      <FieldDescription>Messages arrive <b>from</b> {senderEmail(d)} — the submitter's address goes into Reply-To, so replies reach them and DMARC still passes.</FieldDescription>
    </FieldGroup>
  );
}

export function SecuritySection({ d, set }: SectionProps) {
  const isBrowser = d.mode === "browser";
  return (
    <FieldGroup>
      {isBrowser ? (
        <>
          <Field>
            <FieldLabel htmlFor="origins">Allowed origins (CORS)</FieldLabel>
            <TagInput id="origins" value={d.allowed_origins} onChange={(v) => set({ allowed_origins: v })} placeholder="https://example.com — press Enter to add"
              validate={(v) => (/^https?:\/\/(\*\.)?[A-Za-z0-9.-]+(:\d+)?$/.test(v) ? null : "Use scheme + host, e.g. https://example.com or https://*.example.com")} />
            <FieldDescription>Only pages on these origins can submit. <code>https://*.example.com</code> matches subdomains. <b>Note:</b> this stops other websites, not scripts — pair it with the honeypot, rate limits and Turnstile below.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="honeypot">Honeypot field name</FieldLabel>
            <Input id="honeypot" placeholder="website" value={d.honeypot_field} onChange={(e) => set({ honeypot_field: e.target.value.replace(/\s/g, "") })} />
            <FieldDescription>Add a hidden input with this name to your form. Real visitors leave it empty; bots fill it. Filled submissions get a fake “success”, are stored as <i>honeypot</i>, and are never emailed. Leave empty to disable.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="turnstile">Cloudflare Turnstile secret key <span className="text-muted-foreground">(optional, recommended)</span></FieldLabel>
            <Input id="turnstile" type="password" autoComplete="off" placeholder="0x4AAAAAAA…" value={d.turnstile_secret} onChange={(e) => set({ turnstile_secret: e.target.value })} />
            <FieldDescription>When set, every submission must include a valid <code>cf-turnstile-response</code> token. This is the only control that stops a script copying your endpoint from dev tools.</FieldDescription>
          </Field>
        </>
      ) : (
        <Alert><ShieldCheck /><AlertTitle>API key authentication</AlertTitle>
          <AlertDescription>A secret key is generated when you save this mapping and shown once. Send it as <code>Authorization: Bearer cmfr_…</code> from your backend — never from browser code.</AlertDescription></Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="rl-max">{isBrowser ? "Max per visitor" : "Max per key"}</FieldLabel>
          <Input id="rl-max" type="number" min={1} value={d.rate_limit_max} onChange={(e) => set({ rate_limit_max: e.target.value })} />
        </Field>
        <Field>
          <FieldLabel htmlFor="rl-window">Per (seconds)</FieldLabel>
          <Input id="rl-window" type="number" min={10} value={d.rate_limit_window} onChange={(e) => set({ rate_limit_window: e.target.value })} />
        </Field>
        <Field>
          <FieldLabel htmlFor="daily">Daily cap (0 = none)</FieldLabel>
          <Input id="daily" type="number" min={0} value={d.daily_limit} onChange={(e) => set({ daily_limit: e.target.value })} />
        </Field>
      </div>
      <FieldDescription>Over-limit requests get HTTP 429. The daily cap keeps a flood from burying your inbox.</FieldDescription>
    </FieldGroup>
  );
}

export function ContentSection({ d, set }: SectionProps) {
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="subject">Subject template</FieldLabel>
        <Input id="subject" value={d.subject_template} onChange={(e) => set({ subject_template: e.target.value })} />
        <FieldDescription>Use <code>{"{{mapping}}"}</code> or any payload field, e.g. <code>{"{{name}}"}</code>. Line breaks are stripped for safety.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="replyto">Reply-To field</FieldLabel>
        <Input id="replyto" value={d.reply_to_field} onChange={(e) => set({ reply_to_field: e.target.value.replace(/\s/g, "") })} placeholder="email" />
        <FieldDescription>Payload field holding the submitter's email. When valid, “Reply” in your inbox answers them.</FieldDescription>
      </Field>
    </FieldGroup>
  );
}

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function FiltersSection({ d, set }: SectionProps) {
  const f = d.filters;
  const patch = (p: Partial<Filters>) => set({ filters: { ...f, ...p } });
  return (
    <FieldGroup>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel>Required fields</FieldLabel>
          <TagInput value={f.requiredFields} onChange={(v) => patch({ requiredFields: v })} placeholder="email, message" />
          <FieldDescription>Missing → HTTP 422 with a message the form can show.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Allowed fields <span className="text-muted-foreground">(whitelist)</span></FieldLabel>
          <TagInput value={f.allowedFields} onChange={(v) => patch({ allowedFields: v })} placeholder="empty = accept any" />
          <FieldDescription>When set, every other field is dropped before sending.</FieldDescription>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="maxlen">Max length per field</FieldLabel>
          <Input id="maxlen" type="number" min={1} max={20000} value={f.maxFieldLength} onChange={(e) => patch({ maxFieldLength: Number(e.target.value) || 5000 })} />
        </Field>
        <Field>
          <FieldLabel htmlFor="maxlinks">Max links in a submission</FieldLabel>
          <Input id="maxlinks" type="number" min={0} placeholder="unlimited" value={f.maxLinks ?? ""} onChange={(e) => patch({ maxLinks: e.target.value === "" ? null : Number(e.target.value) })} />
          <FieldDescription>Link-stuffing is the classic spam signal. 0–2 suits most contact forms.</FieldDescription>
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="kw">Blocked keywords</FieldLabel>
        <Textarea id="kw" rows={3} placeholder={"one per line, case-insensitive\nviagra\ncrypto giveaway"} value={f.blockedKeywords.join("\n")} onChange={(e) => patch({ blockedKeywords: lines(e.target.value) })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="bed">Blocked email domains</FieldLabel>
          <Textarea id="bed" rows={3} placeholder={"mailinator.com\nexample.org"} value={f.blockedEmailDomains.join("\n")} onChange={(e) => patch({ blockedEmailDomains: lines(e.target.value) })} />
        </Field>
        <Field>
          <FieldLabel htmlFor="aed">Only allow email domains</FieldLabel>
          <Textarea id="aed" rows={3} placeholder="empty = any domain" value={f.allowedEmailDomains.join("\n")} onChange={(e) => patch({ allowedEmailDomains: lines(e.target.value) })} />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="bip">Blocked IP addresses</FieldLabel>
        <Textarea id="bip" rows={2} placeholder="one per line" value={f.blockedIps.join("\n")} onChange={(e) => patch({ blockedIps: lines(e.target.value) })} />
      </Field>
      <div className="space-y-3 rounded-lg border p-3">
        <label className="flex items-center justify-between gap-4 text-sm"><span><b>Strip HTML tags</b><span className="block text-xs text-muted-foreground">Remove markup from every value. (Values are always escaped in the email regardless.)</span></span><Switch checked={f.stripHtml} onCheckedChange={(v) => patch({ stripHtml: v })} /></label>
        <label className="flex items-center justify-between gap-4 text-sm"><span><b>Require a valid Reply-To email</b><span className="block text-xs text-muted-foreground">Reject submissions whose “{d.reply_to_field || "email"}” field isn't a real address.</span></span><Switch checked={f.requireValidReplyTo} onCheckedChange={(v) => patch({ requireValidReplyTo: v })} /></label>
      </div>
      <Field>
        <FieldLabel htmlFor="ret">Keep records for (days)</FieldLabel>
        <Input id="ret" type="number" min={0} placeholder="instance default" value={d.retention_days} onChange={(e) => set({ retention_days: e.target.value })} />
        <FieldDescription>0 keeps records forever; empty uses the instance default. Purged nightly.</FieldDescription>
      </Field>
    </FieldGroup>
  );
}
