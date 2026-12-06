import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Copy, Loader2, PartyPopper, Rocket } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { PageHeader } from "@/components/page-header";
import { EmailPicker } from "@/components/email-picker";
import { DeliveryTest } from "@/components/delivery-test";
import { IntegrationGuide } from "@/components/integration-guide";
import { CopyButton } from "@/components/copy-button";
import { BasicsSection, ContentSection, FiltersSection, SecuritySection, SenderSection, draftToBody, emptyDraft, senderEmail, type Draft } from "@/components/mapping-form";
import { api, useInstance, useApiMutation } from "@/lib/api";
import type { Mapping } from "@shared/types";
import { cn } from "@/lib/utils";

const steps = [
  { id: "basics", title: "Basics", hint: "Name it and choose who calls it" },
  { id: "sender", title: "Sender", hint: "Domain and from-address" },
  { id: "receiver", title: "Receiver", hint: "Pick a verified inbox" },
  { id: "security", title: "Callers & security", hint: "Origins, honeypot, limits" },
  { id: "content", title: "Content & filters", hint: "Subject and spam filters" },
  { id: "test", title: "Test & confirm", hint: "Prove delivery works" },
] as const;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(step: number, d: Draft): string | null {
  switch (steps[step].id) {
    case "basics": return !d.name.trim() ? "Give the mapping a name." : !d.slug ? "The endpoint slug can't be empty." : null;
    case "sender": return !d.sender_domain || !d.sender_local ? "Choose a sending domain and a sender address." : !EMAIL.test(senderEmail(d)) ? "The sender address isn't valid." : null;
    case "receiver": return !EMAIL.test(d.receiver_email) ? "Pick or enter the receiving email address." : null;
    case "security": return d.mode === "browser" && d.allowed_origins.length === 0 ? "Add at least one allowed origin — browser mappings reject everything else." : null;
    default: return null;
  }
}

export default function MappingWizard() {
  const [params] = useSearchParams();
  const first = params.get("first") === "1";
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: instance } = useInstance();
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>(emptyDraft());
  const [testId, setTestId] = useState<string | null>(null);
  const [done, setDone] = useState<{ mapping: Mapping; apiKey: string | null } | null>(null);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));

  const create = useApiMutation((body: unknown) => api<{ mapping: Mapping; api_key: string | null }>("/mappings", { method: "POST", body }), [["mappings"], ["instance"]]);
  const err = validate(step, d);
  const sender = useMemo(() => senderEmail(d), [d]);
  const baseUrl = instance?.instance.base_url ?? location.origin;

  const save = async () => {
    try {
      const r = await create.mutateAsync({ ...draftToBody(d), test_id: testId });
      setDone({ mapping: r.mapping, apiKey: r.api_key });
      await qc.invalidateQueries({ queryKey: ["mappings"] });
      toast.success("Mapping saved and live");
    } catch (e) { toast.error((e as Error).message); }
  };

  if (done) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <PageHeader title={<span className="flex items-center gap-2"><PartyPopper className="size-6 text-primary" /> {done.mapping.name} is live</span>} description="Submissions to this mapping are now emailed to your inbox and stored in D1." />
        {done.apiKey && (
          <Alert className="border-amber-500/40 bg-amber-500/5"><Copy /><AlertTitle>Copy your API key now — it won't be shown again</AlertTitle>
            <AlertDescription className="space-y-2">
              <div className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 font-mono text-sm"><span className="min-w-0 flex-1 break-all">{done.apiKey}</span><CopyButton value={done.apiKey} label="API key" /></div>
              <span>Keep it in a server-side secret. You can create more keys and revoke this one from the mapping's Integration tab.</span>
            </AlertDescription></Alert>
        )}
        <Card><CardHeader><CardTitle className="text-base">Wire it up</CardTitle><CardDescription>Send your first real submission using one of these snippets.</CardDescription></CardHeader>
          <CardContent><IntegrationGuide mapping={done.mapping} baseUrl={baseUrl} apiKey={done.apiKey} /></CardContent></Card>
        <div className="flex gap-2"><Button onClick={() => navigate(`/mappings/${done.mapping.id}`)}>Open mapping <ArrowRight /></Button><Button variant="outline" onClick={() => navigate("/")}>Go to overview</Button></div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title={first ? "Welcome — let's set up your first mapping" : "New mapping"}
        description={first ? "A mapping connects one form or workflow to a sender address and a verified inbox. It takes about two minutes." : "Create another ingest workflow."}
      />
      <div className="space-y-3">
        <Progress value={((step + 1) / steps.length) * 100} className="h-1.5" />
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {steps.map((s, i) => (
            <li key={s.id} className={cn("flex items-center gap-1.5", i === step ? "font-medium text-foreground" : "text-muted-foreground")}>
              <span className={cn("flex size-5 items-center justify-center rounded-full border text-[11px]", i < step && "border-primary bg-primary text-primary-foreground", i === step && "border-primary text-primary")}>{i < step ? <Check className="size-3" /> : i + 1}</span>
              <span className={cn(i !== step && "hidden sm:inline")}>{s.title}</span>
            </li>
          ))}
        </ol>
      </div>

      <Card>
        <CardHeader><CardTitle>{steps[step].title}</CardTitle><CardDescription>{steps[step].hint}</CardDescription></CardHeader>
        <CardContent>
          {step === 0 && <BasicsSection d={d} set={set} />}
          {step === 1 && <SenderSection d={d} set={set} />}
          {step === 2 && (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="receiver">Receiving email</FieldLabel>
                <EmailPicker id="receiver" value={d.receiver_email} onChange={(v) => set({ receiver_email: v })} />
                <FieldDescription>On Cloudflare's free plan, mail can only be delivered to addresses verified in your account — that is what makes this free.</FieldDescription>
              </Field>
            </FieldGroup>
          )}
          {step === 3 && <SecuritySection d={d} set={set} />}
          {step === 4 && <div className="space-y-6"><ContentSection d={d} set={set} /><FiltersSection d={d} set={set} /></div>}
          {step === 5 && <DeliveryTest sender={sender} receiver={d.receiver_email.trim().toLowerCase()} onConfirmed={setTestId} />}
        </CardContent>
        <CardFooter className="justify-between gap-2">
          <Button variant="ghost" onClick={() => (step === 0 ? navigate(first ? "/setup" : "/mappings") : setStep(step - 1))} disabled={create.isPending}>
            <ArrowLeft /> {step === 0 ? "Cancel" : "Back"}
          </Button>
          {step < steps.length - 1 ? (
            <div className="flex items-center gap-3">
              {err && <span className="hidden text-xs text-muted-foreground sm:inline">{err}</span>}
              <Button onClick={() => setStep(step + 1)} disabled={!!err}>Continue <ArrowRight /></Button>
            </div>
          ) : (
            <Button onClick={save} disabled={!testId || create.isPending}>{create.isPending ? <Loader2 className="animate-spin" /> : <Rocket />} Save mapping</Button>
          )}
        </CardFooter>
      </Card>
      {!first && <p className="text-center text-xs text-muted-foreground"><Link to="/mappings" className="underline">Back to mappings</Link></p>}
    </div>
  );
}
