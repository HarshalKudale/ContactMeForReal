import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, CheckCircle2, ExternalLink, Loader2, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Timeline } from "@/components/timeline";
import { api, ApiError, useApiMutation, useInstance } from "@/lib/api";
import { TOKEN_PERMISSIONS, tokenLink } from "@/lib/cloudflare-link";
import { cn } from "@/lib/utils";

export const SKIP_KEY = "cmfr_skip_connect";

const steps = [
  { id: "create", title: "Create a token", hint: "One click on Cloudflare" },
  { id: "paste", title: "Paste it here", hint: "Shown once by Cloudflare" },
  { id: "done", title: "Connected", hint: "Domains and inboxes found" },
] as const;

interface Found { account: { name: string | null }; domains: number; addresses: number; verified: number }
interface Problem { message: string; field?: string; accounts?: { id: string; name: string | null }[] }

/** Manual fallback: shown only when a pasted token turns out to lack a permission. `flag` marks the missing one. */
function Permissions({ flag }: { flag?: "zone" | "routing" }) {
  const rows = [
    { id: "routing", scope: "Account", item: "Email Routing Addresses", level: "Edit", where: "Your account" },
    { id: "zone", scope: "Zone", item: "Zone", level: "Read", where: "All zones" },
  ] as const;
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.id} className={cn("flex flex-wrap items-center gap-1.5 rounded-lg border p-3 text-sm", flag === r.id && "border-destructive bg-destructive/5")}>
          {[r.scope, r.item, r.level].map((t, k) => <span key={k} className="rounded-md border bg-muted px-2 py-0.5 font-medium">{t}</span>)}
          <span className="px-1 text-muted-foreground">for</span>
          <span className="rounded-md border bg-muted px-2 py-0.5 font-medium">{r.where}</span>
          {flag === r.id && <span className="ml-1 text-xs text-destructive">← add this</span>}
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
  const [problem, setProblem] = useState<Problem | null>(null);
  const connect = useApiMutation((v: { token: string; account_id?: string }) => api<Found & { ok: boolean }>("/cloudflare/token", { method: "PUT", body: v }), [["instance"], ["destinations"], ["domains"]]);
  const cf = instance?.instance.cloudflare;
  const alreadyConnected = cf?.token_configured && !found;

  const submit = async (account_id?: string) => {
    setProblem(null);
    try {
      const r = await connect.mutateAsync({ token: token.trim(), account_id });
      setFound(r); setToken(""); setStep(2);
    } catch (e) {
      const ae = e as ApiError;
      setProblem({ message: ae.message, field: ae.field, accounts: ae.data?.accounts });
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
        <div className="md:pt-2"><Timeline steps={steps} current={alreadyConnected ? 2 : step} /></div>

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
                  <>
                    {cf?.token_unreadable && <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">Your saved token can't be read after the password changed. Create a new one.</div>}
                    <Button asChild size="lg"><a href={tokenLink()} target="_blank" rel="noreferrer">Create token on Cloudflare <ExternalLink /></a></Button>
                    <ol className="list-decimal space-y-1.5 pl-5">
                      <li>Click <b>Continue to summary</b></li>
                      <li>Click <b>Create Token</b></li>
                      <li>Copy the token it shows</li>
                    </ol>
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-muted-foreground">The summary should list</div>
                      {TOKEN_PERMISSIONS.map((p) => (
                        <div key={p.key} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                          <span>{p.label}{"optional" in p && <span className="ml-1.5 text-xs text-muted-foreground">optional</span>}</span>
                          <span className="text-xs text-muted-foreground">{p.scope}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                {step === 1 && (
                  <>
                    <Input type="password" autoFocus autoComplete="off" spellCheck={false} placeholder="Paste your token" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && token.trim().length >= 20) void submit(); }} />
                    {problem?.accounts ? (
                      <div className="space-y-2 rounded-lg border p-3">
                        <div className="font-medium">{problem.message}</div>
                        <div className="grid gap-2">
                          {problem.accounts.map((a) => (
                            <Button key={a.id} variant="outline" className="justify-start" disabled={connect.isPending} onClick={() => submit(a.id)}>{a.name ?? a.id}</Button>
                          ))}
                        </div>
                      </div>
                    ) : problem && (
                      <div className="space-y-3 rounded-lg border border-destructive/50 bg-destructive/5 p-3">
                        <div className="font-medium text-destructive">{problem.message}</div>
                        {flag && <Permissions flag={flag} />}
                        {flag && <p className="text-xs text-muted-foreground">Open the token in Cloudflare (API Tokens → Edit), add it, then paste the token again.</p>}
                      </div>
                    )}
                  </>
                )}
                {step === 2 && found && (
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
                  : step === 1 ? <Button variant="ghost" onClick={() => { setProblem(null); setStep(0); }} disabled={connect.isPending}><ArrowLeft /> Back</Button> : <span />}
                {step === 0 && <Button variant="outline" onClick={() => setStep(1)}>I have my token <ArrowRight /></Button>}
                {step === 1 && <Button onClick={() => submit()} disabled={connect.isPending || token.trim().length < 20}>{connect.isPending && <Loader2 className="animate-spin" />} Connect</Button>}
                {step === 2 && <Button onClick={() => navigate("/mappings/new?first=1")}>Set up your first form <ArrowRight /></Button>}
              </CardFooter>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
