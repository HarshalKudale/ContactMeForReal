import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmDialog, type Confirm } from "@/components/inbox/confirm-dialog";
import { CopyLine, InboxKeys } from "@/components/inbox/keys";
import { DestinationsSection } from "@/components/inbox/destinations-section";
import { Download } from "@/components/inbox/download";
import { EmailCard } from "@/components/inbox/email-card";
import { ProtectionSection } from "@/components/inbox/protection-section";
import { fmtTime, request, useApiMutation, useSession } from "@/lib/api";
import { QUEUE_KEYS } from "@/lib/queue";
import type { Destination, Inbox } from "@shared/types";

const SECTIONS = ["general", "keys", "alerts", "protection", "webhook"] as const;
export type SettingsSection = (typeof SECTIONS)[number];

type Props = { inbox: Inbox; destinations: Destination[]; defaultRetention: number; onDeleted: () => void };

/**
 * An inbox's settings, in a panel on the right: vertical sections, one open at a time. `open` comes from the address
 * (null: closed; a section's name: that one is expanded), so connecting an email provider can bring you straight back.
 */
export function SettingsSheet({ open, onOpen, ...props }: Props & { open: string | null; onOpen: (section: SettingsSection | "all" | null) => void }) {
  const section = SECTIONS.find((s) => s === open) ?? null;
  // Kept while the panel slides away, so nothing folds up on the way out.
  const shown = useRef(section);
  if (open !== null) shown.current = section;
  return (
    <Sheet open={open !== null} onOpenChange={(o) => !o && onOpen(null)}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b pr-12">
          <SheetTitle>{props.inbox.name} settings</SheetTitle>
          <SheetDescription>Slug <code>{props.inbox.slug}</code></SheetDescription>
        </SheetHeader>
        <Sections section={shown.current} onSection={(s) => onOpen(s ?? "all")} {...props} />
      </SheetContent>
    </Sheet>
  );
}

function Sections({ section, onSection, inbox, destinations, defaultRetention, onDeleted }: Props & { section: SettingsSection | null; onSection: (s: SettingsSection | null) => void }) {
  const owner = !!useSession().data?.owner;
  const qc = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  // A section stays mounted once opened, so folding it away doesn't throw away what you were typing.
  const [seen, setSeen] = useState(() => new Set(section ? [section] : []));
  if (section && !seen.has(section)) setSeen(new Set(seen).add(section));

  useEffect(() => {
    if (!section) return;
    box.current?.querySelector(`[data-section="${section}"]`)?.scrollIntoView({ block: "nearest" });
    // These two report on past deliveries, so look at the latest result on opening.
    if (section === "alerts" || section === "webhook") void qc.invalidateQueries({ queryKey: ["queue", inbox.id] });
  }, [section, inbox.id, qc]);

  const on = destinations.filter((d) => d.enabled).length;
  const item = (value: SettingsSection, title: string, summary: string, children: React.ReactNode) => (
    <AccordionItem value={value}>
      {/* Named by its title alone: the section below takes this name, and the summary's words would muddle it. */}
      <AccordionTrigger data-section={value} aria-label={title} aria-describedby={`about-${value}`}>
        <span className="min-w-0">
          <span className="block font-medium">{title}</span>
          <span id={`about-${value}`} className="block truncate text-xs font-normal text-muted-foreground">{summary}</span>
        </span>
      </AccordionTrigger>
      <AccordionContent forceMount>{seen.has(value) && children}</AccordionContent>
    </AccordionItem>
  );

  return (
    <div ref={box} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
      <Accordion type="single" collapsible value={section ?? ""} onValueChange={(v) => onSection((v || null) as SettingsSection | null)}>
        {item("general", "General", "Name, lease, auto-delete, download", <General inbox={inbox} defaultRetention={defaultRetention} onDeleted={onDeleted} />)}
        {item("keys", "Keys", "Look up or replace the ingest and agent keys",
          <div className="space-y-6">
            <InboxKeys inboxId={inbox.id} />
            <p className="border-t pt-4"><Link className="underline underline-offset-4" to={`/inboxes/${inbox.id}/connect`}>See how to connect this inbox</Link></p>
          </div>)}
        {item("alerts", "Alerts", [owner && `Email ${inbox.email_enabled ? "on" : "off"}`, `${on} chat or push`].filter(Boolean).join(" · "),
          <div className="space-y-6">
            {owner && <EmailCard inbox={inbox} />}
            <section className={owner ? "space-y-3 border-t pt-4" : "space-y-3"}>
              <h3 className="font-medium">Chat and push</h3>
              <DestinationsSection inboxId={inbox.id} destinations={destinations} />
            </section>
          </div>)}
        {item("protection", "Protection", "Spam trap, allowed websites, filters", <ProtectionSection inbox={inbox} />)}
        {item("webhook", "Outgoing webhook", inbox.forward_url ? `Sends to ${inbox.forward_url}` : "Off", <Webhook inbox={inbox} />)}
      </Accordion>
    </div>
  );
}

const failed = (e: unknown) => toast.error((e as Error).message);

const EVENTS = [["message.created", "A message arrives"], ["message.replied", "Someone replies"]] as const;

function Webhook({ inbox }: { inbox: Inbox }) {
  const [url, setUrl] = useState(inbox.forward_url ?? "");
  const [events, setEvents] = useState<string[]>(inbox.forward_events);
  const [secret, setSecret] = useState("");
  const [generated, setGenerated] = useState<string | null>(null);
  const save = useApiMutation((body: object) => request<{ forward_secret?: string }>(`/api/inboxes/${inbox.id}`, { method: "PATCH", body }), QUEUE_KEYS);
  const apply = async (body: object, done: string) => {
    try {
      const r = await save.mutateAsync(body);
      if (r.forward_secret) setGenerated(r.forward_secret);
      toast.success(done);
      return true;
    } catch (e) { failed(e); return false; }
  };

  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      if (await apply({ forward_url: url.trim(), forward_events: events, ...(secret.trim() ? { forward_secret: secret.trim() } : {}) }, "Webhook saved")) setSecret("");
    }}>
      <Field>
        <FieldLabel htmlFor="forward-url">Send to (https)</FieldLabel>
        <Input id="forward-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/webhook" inputMode="url" />
        <FieldDescription>Leave empty to send nothing.</FieldDescription>
      </Field>
      <fieldset className="space-y-2">
        <legend className="mb-1 font-medium">When</legend>
        {EVENTS.map(([value, label]) => (
          <label key={value} className="flex items-center gap-2">
            <Checkbox checked={events.includes(value)} onCheckedChange={(v) => setEvents((s) => (v === true ? [...s, value] : s.filter((x) => x !== value)))} />
            {label} <code className="text-xs text-muted-foreground">{value}</code>
          </label>
        ))}
      </fieldset>
      <Field>
        <FieldLabel htmlFor="forward-secret">Signing secret</FieldLabel>
        <Input id="forward-secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={inbox.forward_secret_set ? "A secret is set. Paste to replace it." : "Optional"} maxLength={200} />
        <FieldDescription>Requests carry <code>X-Inbox-Signature</code>, an HMAC-SHA256 of timestamp and body.</FieldDescription>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void apply({ generate_forward_secret: true }, "New signing secret created")}>Generate secret</Button>
          {inbox.forward_secret_set && <Button type="button" variant="ghost" size="sm" onClick={() => void apply({ forward_secret: "" }, "Secret removed").then(() => setGenerated(null))}>Remove secret</Button>}
        </div>
      </Field>
      {generated && <CopyLine label="Secret" value={generated} />}
      {inbox.forward_last_at && (
        <p className={inbox.forward_last_status === "failed" ? "text-destructive" : "text-muted-foreground"}>
          Last delivery {fmtTime(inbox.forward_last_at)}: {inbox.forward_last_status === "failed" ? inbox.forward_last_error : "delivered"}
        </p>
      )}
      <Button type="submit" disabled={save.isPending}>Save webhook</Button>
    </form>
  );
}

function General({ inbox, defaultRetention, onDeleted }: { inbox: Inbox; defaultRetention: number; onDeleted: () => void }) {
  const [retention, setRetention] = useState(inbox.retention_days === null ? "" : String(inbox.retention_days));
  const [name, setName] = useState(inbox.name);
  const [description, setDescription] = useState(inbox.description ?? "");
  const [lease, setLease] = useState(String(inbox.default_lease_seconds));
  const [confirm, setConfirm] = useState<Confirm>(null);
  const save = useApiMutation((body: object) => request(`/api/inboxes/${inbox.id}`, { method: "PATCH", body }), QUEUE_KEYS);
  const remove = useApiMutation(() => request(`/api/inboxes/${inbox.id}`, { method: "DELETE" }));

  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      try { await save.mutateAsync({ name, description, default_lease_seconds: Number(lease), retention_days: retention.trim() === "" ? null : Number(retention) }); toast.success("Saved"); } catch (e) { failed(e); }
    }}>
      <Field><FieldLabel htmlFor="q-name">Name</FieldLabel><Input id="q-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
      <Field><FieldLabel htmlFor="q-description">Description</FieldLabel><Input id="q-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} /></Field>
      <Field>
        <FieldLabel htmlFor="q-lease">Lease (seconds)</FieldLabel>
        <Input id="q-lease" type="number" min={1} max={86400} value={lease} onChange={(e) => setLease(e.target.value)} />
        <FieldDescription>How long a claim lasts before another agent may take the message.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="q-retention">Delete finished messages after (days)</FieldLabel>
        <Input id="q-retention" type="number" min={0} max={3650} value={retention} onChange={(e) => setRetention(e.target.value)}
          placeholder={defaultRetention ? `Default: ${defaultRetention}` : "Default: never"} />
        <FieldDescription>Counted from when a message is done or failed. 0 keeps them forever. Unread and claimed messages are never deleted.</FieldDescription>
      </Field>
      <div className="space-y-2">
        <h3 className="font-medium">Download messages</h3>
        <Download inboxes={[inbox]} />
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
        <Button type="submit" disabled={save.isPending}>Save</Button>
        <Button type="button" variant="destructive" onClick={() => setConfirm({
          title: `Delete ${inbox.name}?`, text: "Its messages and replies are removed for good and its keys stop working.", action: "Delete inbox",
          run: () => void remove.mutateAsync(undefined as never).then(onDeleted).catch(failed),
        })}>Delete inbox</Button>
      </div>
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </form>
  );
}
