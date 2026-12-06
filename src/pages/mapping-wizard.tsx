import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Copy, Loader2, PartyPopper, Rocket } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InboxSetupRow, SenderSetupRow } from "@/components/cloudflare-prereqs";
import { EmailPicker } from "@/components/email-picker";
import { DeliveryTest } from "@/components/delivery-test";
import { IntegrationGuide } from "@/components/integration-guide";
import { CopyButton } from "@/components/copy-button";
import { Timeline } from "@/components/timeline";
import { ModeField, SenderSection, draftToBody, emptyDraft, senderEmail, slugify, type Draft } from "@/components/mapping-form";
import { api, ApiError, useInstance, useApiMutation } from "@/lib/api";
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
      if (!d.slug) return "Use letters or numbers in the name";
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

const initialDraft = (): Draft => ({ ...emptyDraft(), name: "Contact form", slug: "contact-form" });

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
  const current = done ? steps.length - 1 : step;

  const save = async () => {
    // The address slug is hidden here, so a second form with the same name gets contact-form-2, -3, …
    const base = draftToBody(d);
    const root = base.slug || "form";
    try {
      for (let n = 1; ; n++) {
        const slug = n === 1 ? root : `${root.slice(0, 44)}-${n}`;
        try {
          const r = await create.mutateAsync({ ...base, slug, test_id: testId });
          setDone({ mapping: r.mapping, apiKey: r.api_key });
          await qc.invalidateQueries({ queryKey: ["mappings"] });
          return;
        } catch (e) {
          if ((e as ApiError).code !== "slug_taken" || n >= 25) throw e;
        }
      }
    } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{done ? "You're live" : first ? "Let's get you set up" : "New form"}</h1>
        {first && !done && <p className="text-sm text-muted-foreground">Five quick steps.</p>}
      </div>
      <div className="grid items-start gap-6 md:grid-cols-[200px_1fr] md:gap-10">
        <div className="md:pt-2"><Timeline steps={steps} current={current} /></div>

        {done ? (
          <div className="min-w-0 space-y-4">
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><PartyPopper className="size-5 text-primary" /> {done.mapping.name} is live</CardTitle><CardDescription>Add it to your site.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                {done.apiKey && (
                  <Alert className="border-amber-500/40 bg-amber-500/5"><Copy /><AlertTitle>Copy your secret key now — shown once</AlertTitle>
                    <AlertDescription><div className="mt-1 flex items-center gap-2 rounded-md border bg-background px-3 py-2 font-mono text-sm"><span className="min-w-0 flex-1 break-all">{done.apiKey}</span><CopyButton value={done.apiKey} label="Secret key" /></div></AlertDescription></Alert>
                )}
                <IntegrationGuide mapping={done.mapping} baseUrl={baseUrl} apiKey={done.apiKey} />
              </CardContent>
              <CardFooter className="gap-2"><Button onClick={() => navigate(`/mappings/${done.mapping.id}`)}>Open form <ArrowRight /></Button><Button variant="outline" onClick={() => navigate("/")}>Overview</Button></CardFooter>
            </Card>
          </div>
        ) : (
          <Card className="min-w-0 gap-4 overflow-hidden pb-0">
            <CardHeader><CardTitle>{steps[step].title}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {step === 0 && (
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="name">Name</FieldLabel>
                    <Input id="name" value={d.name} onChange={(e) => set({ name: e.target.value, slug: slugify(e.target.value) })} />
                  </Field>
                  <ModeField d={d} set={set} />
                  {d.mode === "browser" && (
                    <Field>
                      <FieldLabel htmlFor="site">Your website</FieldLabel>
                      <Input id="site" inputMode="url" autoComplete="off" placeholder="example.com" value={site} onChange={(e) => onSite(e.target.value)} />
                    </Field>
                  )}
                </FieldGroup>
              )}
              {step === 1 && (
                <>
                  <SenderSection d={d} set={set} />
                  <SenderSetupRow />
                </>
              )}
              {step === 2 && (
                <>
                  <FieldGroup>
                    <Field>
                      <FieldLabel>Send messages to</FieldLabel>
                      <EmailPicker id="receiver" value={d.receiver_email} onChange={(v) => set({ receiver_email: v })} />
                    </Field>
                  </FieldGroup>
                  {!instance?.instance.cloudflare.token_configured && <InboxSetupRow />}
                </>
              )}
              {step === 3 && <DeliveryTest sender={sender} receiver={d.receiver_email.trim().toLowerCase()} onConfirmed={setTestId} />}
            </CardContent>
            <CardFooter className="justify-between gap-2">
              {first && step === 0 ? <span /> : (
                <Button variant="ghost" onClick={() => (step === 0 ? navigate("/mappings") : setStep(step - 1))} disabled={create.isPending}><ArrowLeft /> {step === 0 ? "Cancel" : "Back"}</Button>
              )}
              {step < 3 ? (
                <div className="flex items-center gap-3">
                  {err && <span className="hidden text-xs text-muted-foreground sm:inline">{err}</span>}
                  <Button onClick={() => setStep(step + 1)} disabled={!!err}>Continue <ArrowRight /></Button>
                </div>
              ) : (
                <Button onClick={save} disabled={!testId || create.isPending}>{create.isPending ? <Loader2 className="animate-spin" /> : <Rocket />} Go live</Button>
              )}
            </CardFooter>
          </Card>
        )}
      </div>
      {!first && !done && <p className="mt-6 text-center text-xs text-muted-foreground"><Link to="/mappings" className="underline">Back to forms</Link></p>}
    </div>
  );
}
