import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, CheckCircle2, ExternalLink, Loader2, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/components/copy-button";
import { Timeline } from "@/components/timeline";
import { api, ApiError, useApiMutation, useInstance } from "@/lib/api";
import { cn } from "@/lib/utils";

const TOKENS_URL = "https://dash.cloudflare.com/profile/api-tokens";
const TOKEN_NAME = "ContactMeForReal";
export const SKIP_KEY = "cmfr_skip_connect";

const steps = [
  { id: "open", title: "Open Cloudflare", hint: "Go to API Tokens" },
  { id: "form", title: "Fill in the form", hint: "Name and two permissions" },
  { id: "paste", title: "Paste the token", hint: "Shown once by Cloudflare" },
  { id: "done", title: "Connected", hint: "Domains and inboxes found" },
] as const;

interface Found { account: { name: string | null }; domains: number; addresses: number; verified: number }

/** The two permissions the token needs, as they appear in Cloudflare's form. `flag` marks the one that's missing. */
function Permissions({ flag }: { flag?: "zone" | "routing" }) {
  const rows = [
    { id: "routing", start: "Start with an Account policy", scope: "Account", item: "Email Routing Addresses", level: "Edit", where: "Your account" },
    { id: "zone", start: "Then add another policy → Zone", scope: "Zone", item: "Zone", level: "Read", where: "All zones" },
  ] as const;
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={r.id} className={cn("rounded-lg border p-3", flag === r.id && "border-destructive bg-destructive/5")}>
          <div className="mb-2 text-xs font-medium text-muted-foreground">Policy {i + 1} · {r.start}{flag === r.id && <span className="ml-2 text-destructive">← missing or wrong</span>}</div>
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            {[r.scope, r.item, r.level].map((t, k) => <span key={k} className="rounded-md border bg-muted px-2 py-0.5 font-medium">{t}</span>)}
            <span className="px-1 text-muted-foreground">for</span>
            <span className="rounded-md border bg-muted px-2 py-0.5 font-medium">{r.where}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function ConnectPage() {
  const navigate = useNavigate();
  const { data: instance } = useInstance();
  const [step, setStep] = useState(0);
  const [token, setToken] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [problem, setProblem] = useState<{ message: string; field?: string } | null>(null);
  const connect = useApiMutation((t: string) => api<Found & { ok: boolean }>("/cloudflare/token", { method: "PUT", body: { token: t } }), [["instance"], ["destinations"], ["domains"]]);
  const alreadyConnected = instance?.instance.cloudflare.token_configured && !found;

  const submit = async () => {
    setProblem(null);
    try {
      const r = await connect.mutateAsync(token.trim());
      setFound(r); setToken(""); setStep(3);
    } catch (e) {
      const ae = e as ApiError;
      setProblem({ message: ae.message, field: ae.field });
    }
  };
  const skip = () => { localStorage.setItem(SKIP_KEY, "1"); navigate("/mappings/new?first=1"); };
  const flag = problem?.field === "zone" || problem?.field === "routing" ? problem.field : undefined;

  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="mb-6">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><PlugZap className="size-6 text-primary" /> Connect Cloudflare</h1>
        <p className="text-sm text-muted-foreground">Takes about a minute. Lets us list your domains and inboxes.</p>
      </div>
      <div className="grid items-start gap-6 md:grid-cols-[200px_1fr] md:gap-10">
        <div className="md:pt-2"><Timeline steps={steps} current={alreadyConnected ? 3 : step} /></div>

        <Card className="min-w-0 gap-4 overflow-hidden pb-0">
          {alreadyConnected ? (
            <>
              <CardHeader><CardTitle className="flex items-center gap-2"><CheckCircle2 className="size-5 text-emerald-500" /> Already connected</CardTitle></CardHeader>
              <CardFooter className="justify-between"><Button asChild variant="ghost"><Link to="/settings"><ArrowLeft /> Settings</Link></Button><Button onClick={() => navigate("/mappings/new?first=1")}>Set up a form <ArrowRight /></Button></CardFooter>
            </>
          ) : (
            <>
              <CardHeader><CardTitle>{steps[step].title}</CardTitle></CardHeader>
              <CardContent className="space-y-4 text-sm">
                {step === 0 && (
                  <ol className="list-decimal space-y-2 pl-5">
                    <li>Click <b>Open API Tokens</b> below</li>
                    <li>Click <b>Create Token</b></li>
                    <li>Choose <b>Create Custom Token</b> (or start from scratch)</li>
                    <li>Ignore <b>Start with a User policy</b></li>
                  </ol>
                )}
                {step === 0 && <Button asChild><a href={TOKENS_URL} target="_blank" rel="noreferrer">Open API Tokens <ExternalLink /></a></Button>}
                {step === 1 && (
                  <>
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-muted-foreground">Token name</div>
                      <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono"><span className="flex-1">{TOKEN_NAME}</span><CopyButton value={TOKEN_NAME} label="Name" /></div>
                    </div>
                    <div className="text-xs font-medium text-muted-foreground">Add these two policies</div>
                    <Permissions />
                    <p className="text-xs text-muted-foreground">Leave expiry empty. Click <b>Continue to summary</b>, then <b>Create Token</b>.</p>
                  </>
                )}
                {step === 2 && (
                  <>
                    <Input type="password" autoFocus autoComplete="off" spellCheck={false} placeholder="Paste your token" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && token.trim().length >= 20) void submit(); }} />
                    {problem && (
                      <div className="space-y-3 rounded-lg border border-destructive/50 bg-destructive/5 p-3">
                        <div className="font-medium text-destructive">{problem.message}</div>
                        {flag && <Permissions flag={flag} />}
                        {flag && <p className="text-xs text-muted-foreground">Edit the token in Cloudflare (API Tokens → Edit), then paste it again.</p>}
                      </div>
                    )}
                  </>
                )}
                {step === 3 && found && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-medium"><CheckCircle2 className="size-5 text-emerald-500" /> Connected{found.account.name ? ` to ${found.account.name}` : ""}</div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-lg border p-3"><div className="text-2xl font-semibold">{found.domains}</div><div className="text-xs text-muted-foreground">{found.domains === 1 ? "domain" : "domains"} found</div></div>
                      <div className="rounded-lg border p-3"><div className="text-2xl font-semibold">{found.verified}</div><div className="text-xs text-muted-foreground">verified {found.verified === 1 ? "inbox" : "inboxes"}</div></div>
                    </div>
                  </div>
                )}
              </CardContent>
              <CardFooter className="justify-between gap-2">
                {step === 0 ? <Button variant="ghost" onClick={skip}>Skip for now</Button>
                  : step < 3 ? <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={connect.isPending}><ArrowLeft /> Back</Button> : <span />}
                {step < 2 && <Button onClick={() => setStep(step + 1)}>{step === 0 ? "I'm on the form" : "I created it"} <ArrowRight /></Button>}
                {step === 2 && <Button onClick={submit} disabled={connect.isPending || token.trim().length < 20}>{connect.isPending && <Loader2 className="animate-spin" />} Connect</Button>}
                {step === 3 && <Button onClick={() => navigate("/mappings/new?first=1")}>Set up your first form <ArrowRight /></Button>}
              </CardFooter>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
