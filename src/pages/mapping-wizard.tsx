import { useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Copy, Globe, Inbox, Loader2, MailCheck, PartyPopper, Rocket, Send } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InboxSetupRow, SenderSetupRow } from "@/components/cloudflare-prereqs";
import { EmailPicker } from "@/components/email-picker";
import { DeliveryTest } from "@/components/delivery-test";
import { IntegrationGuide } from "@/components/integration-guide";
import { CopyButton } from "@/components/copy-button";
import { OnboardingShell, PageHeading } from "@/components/onboarding-shell";
import { ModeField, SenderSection, draftToBody, emptyDraft, senderEmail, type Draft } from "@/components/mapping-form";
import { api, useInstance, useApiMutation } from "@/lib/api";
import { originsFromSite, senderDomainFromSite } from "@/lib/site";
import type { Mapping } from "@shared/types";

const steps = [
  { id: "form", title: "Your form", hint: "Name and website" },
  { id: "sender", title: "Sender", hint: "Where emails come from" },
  { id: "inbox", title: "Inbox", hint: "Where they arrive" },
  { id: "test", title: "Test", hint: "One quick check" },
  { id: "live", title: "Live", hint: "Add it to your site" },
] as const;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN = /^([a-z0-9-]+\.)+[a-z]{2,}$/;

function validate(step: number, d: Draft, site: string): string | null {
  switch (steps[step].id) {
    case "form":
      if (!d.name.trim()) return "Give it a name";
      if (d.mode === "browser" && originsFromSite(site).length === 0) return "Enter your website, e.g. example.com";
      return null;
    case "sender":
      if (!DOMAIN.test(d.sender_domain)) return "Enter a domain, e.g. example.com";
      return d.sender_local ? null : "Enter a sender name, e.g. contact";
    case "inbox":
      return EMAIL.test(d.receiver_email) ? null : "Enter the inbox that should receive messages";
    default: return null;
  }
}

/** Onboarding pages use larger fields than the dashboard forms they share components with. */
const BIG_FIELDS = "[&_input]:h-12 [&_input]:text-base [&_[data-slot=input-group]]:h-12 [&_[data-slot=select-trigger]]:h-12 [&_[data-slot=select-trigger]]:text-base";

const initialDraft = (): Draft => ({ ...emptyDraft(), name: "Contact form" });

export default function MappingWizard() {
  const [params] = useSearchParams();
  const first = params.get("first") === "1";
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: instance } = useInstance();
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>(initialDraft);
  const [site, setSite] = useState("");
  const [testId, setTestId] = useState<string | null>(null);
  const [done, setDone] = useState<{ mapping: Mapping; apiKey: string | null } | null>(null);
  const derivedDomain = useRef("");
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));

  // The website drives the allowed websites and, until edited, the sender domain.
  const onSite = (value: string) => {
    setSite(value);
    const suggestion = senderDomainFromSite(value);
    setD((x) => {
      const untouched = x.sender_domain === "" || x.sender_domain === derivedDomain.current;
      derivedDomain.current = suggestion;
      return { ...x, allowed_origins: originsFromSite(value), ...(untouched ? { sender_domain: suggestion } : {}) };
    });
  };

  const create = useApiMutation((body: unknown) => api<{ mapping: Mapping; api_key: string | null }>("/mappings", { method: "POST", body }), [["mappings"], ["instance"]]);
  const err = validate(step, d, site);
  const sender = useMemo(() => senderEmail(d), [d]);
  const baseUrl = instance?.instance.base_url ?? location.origin;
  const current = done ? steps.length : step;

  const save = async () => {
    try {
      const r = await create.mutateAsync({ ...draftToBody(d), test_id: testId });
      setDone({ mapping: r.mapping, apiKey: r.api_key });
      await qc.invalidateQueries({ queryKey: ["mappings"] });
    } catch (e) { toast.error((e as Error).message); }
  };

  const heading = [
    { title: "Name your form", subtitle: "What it's called, and where it will live.", icon: <Globe className="size-6" /> },
    { title: "Choose the sender", subtitle: "Messages will arrive from this address.", icon: <Send className="size-6" /> },
    { title: "Where should messages go?", subtitle: "Pick a verified inbox, or add a new one.", icon: <Inbox className="size-6" /> },
    { title: "Send a test", subtitle: "We email a 6-digit code to your inbox. Type it in to confirm everything works.", icon: <MailCheck className="size-6" /> },
  ][step];

  const footer = done ? (
    <>
      <Button variant="ghost" size="lg" onClick={() => navigate("/")}>Overview</Button>
      <Button size="lg" onClick={() => navigate(`/mappings/${done.mapping.id}`)}>Open form <ArrowRight /></Button>
    </>
  ) : (
    <>
      {step === 0 ? <span /> : <Button variant="ghost" size="lg" onClick={() => setStep(step - 1)} disabled={create.isPending}><ArrowLeft /> Back</Button>}
      {step < 3 ? (
        <div className="flex items-center gap-3">
          {err && <span className="hidden text-xs text-muted-foreground sm:inline">{err}</span>}
          <Button size="lg" onClick={() => setStep(step + 1)} disabled={!!err}>Continue <ArrowRight /></Button>
        </div>
      ) : (
        <Button size="lg" onClick={save} disabled={!testId || create.isPending}>{create.isPending ? <Loader2 className="animate-spin" /> : <Rocket />} Go live</Button>
      )}
    </>
  );

  return (
    <OnboardingShell
      title={first ? "Let's get you set up" : "New form"}
      tagline="Five quick steps. Each one is a single page."
      steps={steps}
      current={current}
      wide={!!done}
      footer={footer}
      exit={first && !done ? undefined : { label: "Close", onClick: () => navigate(done ? "/" : "/mappings") }}
      note="Your messages are delivered by Cloudflare and stored only in your own database."
    >
      {done ? (
        <>
          <div className="mb-8 space-y-3">
            <div className="relative flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
              <span aria-hidden className="absolute inset-0 rounded-2xl bg-primary/40 motion-safe:animate-ping [animation-iteration-count:2]" />
              <PartyPopper className="relative size-7 animate-in zoom-in-50 duration-500" />
            </div>
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">{done.mapping.name} is live</h2>
            <p className="text-base text-muted-foreground md:text-lg">Add it to your site.</p>
          </div>
          <div className="space-y-4">
            {done.apiKey && (
              <Alert className="border-amber-500/40 bg-amber-500/5"><Copy /><AlertTitle>Copy your secret key now — shown once</AlertTitle>
                <AlertDescription><div className="mt-1 flex items-center gap-2 rounded-md border bg-background px-3 py-2 font-mono text-sm"><span className="min-w-0 flex-1 break-all">{done.apiKey}</span><CopyButton value={done.apiKey} label="Secret key" /></div></AlertDescription></Alert>
            )}
            <IntegrationGuide mapping={done.mapping} baseUrl={baseUrl} apiKey={done.apiKey} />
          </div>
        </>
      ) : (
        <>
          <PageHeading title={heading.title} subtitle={heading.subtitle} icon={heading.icon} />
          {step === 0 && (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="name">Name</FieldLabel>
                <Input id="name" className="h-12 text-base" value={d.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <ModeField d={d} set={set} />
              {d.mode === "browser" && (
                <Field>
                  <FieldLabel htmlFor="site">Your website</FieldLabel>
                  <Input id="site" className="h-12 text-base" inputMode="url" autoComplete="off" placeholder="example.com" value={site} onChange={(e) => onSite(e.target.value)} />
                </Field>
              )}
            </FieldGroup>
          )}
          {step === 1 && (
            <div className={BIG_FIELDS + " space-y-4"}>
              <SenderSection d={d} set={set} />
              <SenderSetupRow domain={d.sender_domain} />
            </div>
          )}
          {step === 2 && (
            <div className={BIG_FIELDS + " space-y-4"}>
              <FieldGroup>
                <Field>
                  <FieldLabel>Send messages to</FieldLabel>
                  <EmailPicker id="receiver" value={d.receiver_email} onChange={(v) => set({ receiver_email: v })} />
                </Field>
              </FieldGroup>
              {!instance?.instance.cloudflare.token_configured && <InboxSetupRow />}
            </div>
          )}
          {step === 3 && <DeliveryTest sender={sender} receiver={d.receiver_email.trim().toLowerCase()} onConfirmed={setTestId} />}
        </>
      )}
    </OnboardingShell>
  );
}
