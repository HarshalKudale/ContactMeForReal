import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, ExternalLink, Globe, Loader2, MailCheck, PlugZap, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OnboardingShell, PageHeading } from "@/components/onboarding-shell";
import { api, ApiError, useDestinations, useDomains, useInstance, useMappings } from "@/lib/api";
import { TOKEN_PERMISSIONS, tokenLink } from "@/lib/cloudflare-link";
import { cn } from "@/lib/utils";

export const SKIP_KEY = "cmfr_skip_connect";

const steps = [
  { id: "create", title: "Create a token", hint: "One click on Cloudflare" },
  { id: "paste", title: "Paste it", hint: "Cloudflare shows it once" },
  { id: "connect", title: "Connect", hint: "We check and save it" },
] as const;

/** Every row below is a real request. This only keeps a very fast answer on screen long enough to read. */
const MIN_ROW_MS = 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function timed<T>(call: Promise<T>): Promise<T> {
  const start = Date.now();
  try {
    return await call;
  } finally {
    const left = MIN_ROW_MS - (Date.now() - start);
    if (left > 0) await sleep(left);
  }
}

type RowId = "check" | "save" | "domains" | "inboxes";
type Status = "pending" | "active" | "done" | "error";
const ROWS: { id: RowId; active: string; done: string }[] = [
  { id: "check", active: "Checking your token", done: "Token accepted" },
  { id: "save", active: "Saving it securely", done: "Saved and encrypted" },
  { id: "domains", active: "Getting your domains", done: "Domains found" },
  { id: "inboxes", active: "Getting your verified inboxes", done: "Inboxes found" },
];
const ORDER: RowId[] = ["check", "save", "domains", "inboxes"];
const idle = (): Record<RowId, { status: Status; detail?: ReactNode }> => ({ check: { status: "pending" }, save: { status: "pending" }, domains: { status: "pending" }, inboxes: { status: "pending" } });

interface Failure { row: RowId; message: string; field?: string; accounts?: { id: string; name: string | null }[] }
interface CheckResult { account: { id: string; name: string | null } }
interface DomainsResult { zones: string[]; configured: boolean }
interface InboxesResult { addresses: { email: string; verified: boolean }[]; configured: boolean }

const PERM_ICONS = [Globe, MailCheck, Send];

/** Manual fallback: shown only when a pasted token lacks a permission. `flag` marks the missing one. */
function Permissions({ flag }: { flag?: "zone" | "routing" }) {
  const rows = [
    { id: "routing", label: "Account · Email Routing Addresses · Edit", where: "Your account" },
    { id: "zone", label: "Zone · Zone · Read", where: "All zones" },
  ] as const;
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.id} className={cn("flex items-center justify-between gap-3 rounded-lg border bg-background p-3 text-sm", flag === r.id && "border-destructive")}>
          <span className="font-medium">{r.label}</span>
          <span className="text-xs text-muted-foreground">{r.where}{flag === r.id && <b className="ml-2 text-destructive">add this</b>}</span>
        </div>
      ))}
    </div>
  );
}

function RowIcon({ status }: { status: Status }) {
  if (status === "active") return <Loader2 className="size-5 shrink-0 animate-spin text-primary" />;
  if (status === "done") return <CheckCircle2 className="size-5 animate-in zoom-in-50 text-emerald-500 duration-300" />;
  if (status === "error") return <AlertTriangle className="size-5 animate-in zoom-in-50 text-destructive duration-300" />;
  return <span className="block size-5 shrink-0 rounded-full border-2 border-muted-foreground/25" />;
}

function Chips({ items, max = 4 }: { items: string[]; max?: number }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {items.slice(0, max).map((x) => <span key={x} className="rounded-md border bg-muted px-2 py-0.5 text-xs font-medium">{x}</span>)}
      {items.length > max && <span className="px-1 py-0.5 text-xs text-muted-foreground">+{items.length - max} more</span>}
    </div>
  );
}

/** What the connected token can see. Mounted only on the "connected" screen so the connect flow itself makes no extra requests. */
function ConnectedSummary() {
  const domains = useDomains();
  const inboxes = useDestinations();
  const verified = (inboxes.data?.addresses ?? []).filter((a) => a.verified).map((a) => a.email);
  return (
    <ul className="space-y-3">
      <li className="flex gap-4 rounded-xl border p-4">
        <Globe className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1"><div className="font-medium">Domains</div>
          {domains.isLoading ? <div className="text-sm text-muted-foreground">Loading…</div> : <><div className="text-sm text-muted-foreground">{domains.data?.zones.length ?? 0} found</div><Chips items={domains.data?.zones ?? []} max={6} /></>}
        </div>
      </li>
      <li className="flex gap-4 rounded-xl border p-4">
        <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1"><div className="font-medium">Verified inboxes</div>
          {inboxes.isLoading ? <div className="text-sm text-muted-foreground">Loading…</div> : <><div className="text-sm text-muted-foreground">{verified.length ? `${verified.length} verified` : "None yet. You'll add one when you create a form."}</div><Chips items={verified} max={6} /></>}
        </div>
      </li>
    </ul>
  );
}

export default function ConnectPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: instance } = useInstance();
  const { data: forms } = useMappings();
  const firstRun = (forms?.mappings.length ?? 0) === 0;
  const cf = instance?.instance.cloudflare;

  // "auto" shows the already-connected screen; any action here moves to the guided flow.
  const [phase, setPhase] = useState<"auto" | "flow">("auto");
  const [page, setPage] = useState(0);
  const [token, setToken] = useState("");
  const [rows, setRows] = useState(idle);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [finished, setFinished] = useState(false);
  const [accountName, setAccountName] = useState<string | null>(null);
  const accountId = useRef<string | undefined>(undefined);
  const secret = useRef("");
  const runId = useRef(0);
  useEffect(() => () => { runId.current = -1; }, []);

  const goNext = () => navigate(firstRun ? "/mappings/new?first=1" : "/settings");
  const exit = () => {
    if (firstRun) localStorage.setItem(SKIP_KEY, "1");
    goNext();
  };

  const run = async (from: RowId, chosenAccount?: string) => {
    const id = ++runId.current;
    const live = () => runId.current === id;
    const mark = (row: RowId, status: Status, detail?: ReactNode) => live() && setRows((r) => ({ ...r, [row]: { status, detail } }));
    const fail = (row: RowId, e: unknown) => {
      const ae = e as ApiError;
      mark(row, "error");
      if (live()) setFailure({ row, message: ae?.message || "Something went wrong. Try again.", field: ae?.field, accounts: ae?.data?.accounts });
    };
    setFailure(null);
    setFinished(false);
    setRows((r) => {
      const next = { ...r };
      for (const row of ORDER.slice(ORDER.indexOf(from))) next[row] = { status: "pending" };
      return next;
    });
    if (chosenAccount) accountId.current = chosenAccount;

    if (from === "check") {
      mark("check", "active");
      try {
        const r = await timed(api<CheckResult>("/cloudflare/token/check", { method: "POST", body: { token: secret.current, account_id: accountId.current } }));
        accountId.current = r.account.id;
        if (live()) setAccountName(r.account.name);
        mark("check", "done", r.account.name ? `Account: ${r.account.name}` : undefined);
      } catch (e) { return fail("check", e); }
      from = "save";
    }
    if (from === "save") {
      mark("save", "active");
      try {
        await timed(api("/cloudflare/token", { method: "PUT", body: { token: secret.current, account_id: accountId.current } }));
        secret.current = ""; // the token now lives only in the encrypted store
        if (live()) setToken("");
        mark("save", "done", "Locked with your admin password");
      } catch (e) { return fail("save", e); }
      from = "domains";
    }
    if (from === "domains") {
      mark("domains", "active");
      try {
        const d = await timed(api<DomainsResult>("/cloudflare/domains"));
        if (!d.configured) throw new ApiError(400, "not_connected", "Cloudflare didn't answer with the saved token. Try again.");
        mark("domains", "done", <><span>{d.zones.length} {d.zones.length === 1 ? "domain" : "domains"} found</span><Chips items={d.zones} /></>);
      } catch (e) { return fail("domains", e); }
      from = "inboxes";
    }
    mark("inboxes", "active");
    try {
      const i = await timed(api<InboxesResult>("/cloudflare/destinations"));
      const verified = i.addresses.filter((a) => a.verified).map((a) => a.email);
      mark("inboxes", "done", verified.length
        ? <><span>{verified.length} verified {verified.length === 1 ? "inbox" : "inboxes"}</span><Chips items={verified} /></>
        : "None yet. You'll add one in the next step.");
    } catch (e) { return fail("inboxes", e); }
    if (!live()) return;
    setFinished(true);
    qc.invalidateQueries({ queryKey: ["instance"] });
    qc.invalidateQueries({ queryKey: ["domains"] });
    qc.invalidateQueries({ queryKey: ["destinations"] });
  };

  const startConnect = () => {
    secret.current = token.trim();
    accountId.current = undefined;
    setPage(2);
    void run("check");
  };
  const backToToken = () => {
    runId.current++; // abandon anything in flight
    setFailure(null); setFinished(false); setRows(idle()); setPage(1);
  };

  if (!instance || !forms) return <div className="grid h-svh place-items-center"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>;

  const shellProps = {
    title: "Connect Cloudflare",
    tagline: "So we can list your domains and inboxes for you.",
    steps,
    exit: { label: firstRun ? "Skip for now" : "Close", onClick: exit },
    note: "Your token is encrypted with your admin password and is never shown again.",
  } as const;

  // ---- already connected --------------------------------------------------------------------
  if (phase === "auto" && cf?.token_configured) {
    return (
      <OnboardingShell {...shellProps} current={steps.length}
        footer={<><Button variant="ghost" size="lg" onClick={exit}>Close</Button><div className="flex gap-2"><Button variant="outline" size="lg" onClick={() => { setPhase("flow"); setPage(0); }}>Use a different token</Button><Button size="lg" onClick={goNext}>{firstRun ? "Set up your first form" : "Done"} <ArrowRight /></Button></div></>}>
        <PageHeading icon={<ShieldCheck className="size-6" />} title="Cloudflare is connected" subtitle={cf.account_name ? `Connected to ${cf.account_name}.` : "Your domains and inboxes are available."} />
        <ConnectedSummary />
      </OnboardingShell>
    );
  }

  // ---- guided flow ---------------------------------------------------------------------------
  const flag = failure?.field === "zone" || failure?.field === "routing" ? failure.field : undefined;
  const canRetryHere = failure && !failure.accounts && !flag && failure.row !== "check";

  let footer: ReactNode;
  if (page === 0) footer = <><span /><Button size="lg" onClick={() => setPage(1)}>I have my token <ArrowRight /></Button></>;
  else if (page === 1) footer = <><Button variant="ghost" size="lg" onClick={() => setPage(0)}><ArrowLeft /> Back</Button><Button size="lg" onClick={startConnect} disabled={token.trim().length < 20}>Connect <ArrowRight /></Button></>;
  else if (finished) footer = <><span /><Button size="lg" onClick={goNext}>{firstRun ? "Set up your first form" : "Done"} <ArrowRight /></Button></>;
  else if (failure && !failure.accounts) footer = <><Button variant="ghost" size="lg" onClick={backToToken}><ArrowLeft /> Paste a different token</Button>{canRetryHere ? <Button size="lg" onClick={() => void run(failure.row)}>Try again</Button> : failure.row === "check" && !flag ? <Button size="lg" onClick={() => void run("check")}>Try again</Button> : <span />}</>;
  else footer = <><span /><Button size="lg" disabled><Loader2 className="animate-spin" /> Connecting</Button></>;

  const heading = finished ? { title: "You're connected", subtitle: accountName ? `Everything checks out for ${accountName}.` : "Everything checks out." }
    : failure ? (failure.row === "check"
      ? { title: "We couldn't verify the token", subtitle: "Nothing was saved. Fix this and try again." }
      : failure.row === "save"
        ? { title: "We couldn't save the token", subtitle: "It checked out, but wasn't stored. Try again." }
        : { title: "Your token is saved", subtitle: `We couldn't load your ${failure.row === "domains" ? "domains" : "inboxes"} just now. Try again.` })
      : { title: "Connecting to Cloudflare", subtitle: "This takes a few seconds." };

  return (
    <OnboardingShell {...shellProps} current={finished ? steps.length : page} pageKey={page} footer={footer}>
      {page === 0 && (
        <>
          <PageHeading icon={<PlugZap className="size-6" />} title="Create a Cloudflare token" subtitle="One click. We've filled in the permissions for you." />
          {cf?.token_unreadable && <div className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm">Your saved token can't be read after the password changed. Create a new one.</div>}
          <Button asChild size="lg" className="h-12 w-full text-base"><a href={tokenLink()} target="_blank" rel="noreferrer">Create token on Cloudflare <ExternalLink /></a></Button>
          <ol className="mt-8 space-y-4">
            {["Click Continue to summary", "Click Create Token", "Copy the token it shows"].map((t, i) => (
              <li key={t} className="flex items-center gap-3 animate-in fade-in-0 slide-in-from-bottom-2 duration-500 fill-mode-backwards" style={{ animationDelay: `${150 + i * 90}ms` }}>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{i + 1}</span>
                <span className="text-base">{t}</span>
              </li>
            ))}
          </ol>
          <div className="mt-8 space-y-2">
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">The summary should list</div>
            {TOKEN_PERMISSIONS.map((p, i) => {
              const Icon = PERM_ICONS[i];
              return (
                <div key={p.key} className="flex items-center gap-3 rounded-xl border bg-card p-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{p.label}{"optional" in p && <span className="ml-1.5 text-xs font-normal text-muted-foreground">optional</span>}</span>
                    <span className="block text-xs text-muted-foreground">{p.scope}</span>
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}

      {page === 1 && (
        <>
          <PageHeading title="Paste your token" subtitle="Paste it here and we'll check it, then store it encrypted." />
          <Input type="password" autoFocus autoComplete="off" spellCheck={false} placeholder="Paste your token" className="h-12 text-base" value={token}
            onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && token.trim().length >= 20) startConnect(); }} />
          <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><ShieldCheck className="size-4" /> It never leaves your Worker.</p>
        </>
      )}

      {page === 2 && (
        <>
          <PageHeading title={heading.title} subtitle={heading.subtitle} />
          <ul className="space-y-3">
            {ROWS.map((r, i) => {
              const row = rows[r.id];
              return (
                <li key={r.id} data-row={r.id} data-status={row.status} className={cn("flex gap-4 rounded-xl border p-4 transition-colors duration-300 motion-reduce:transition-none animate-in fade-in-0 slide-in-from-bottom-2 duration-500 fill-mode-backwards",
                  row.status === "active" && "border-primary/50 bg-primary/5", row.status === "error" && "border-destructive/50 bg-destructive/5")} style={{ animationDelay: `${i * 80}ms` }}>
                  <span className="shrink-0 pt-0.5"><RowIcon status={row.status} /></span>
                  <div className="min-w-0 flex-1">
                    <div className={cn("font-medium", row.status === "pending" && "text-muted-foreground")}>{row.status === "done" ? r.done : r.active}</div>
                    {row.detail && <div className="mt-0.5 animate-in fade-in-0 text-sm text-muted-foreground duration-500">{row.detail}</div>}
                    {row.status === "error" && failure?.row === r.id && <div className="mt-1 text-sm text-destructive">{failure.message}</div>}
                  </div>
                </li>
              );
            })}
          </ul>

          {failure?.accounts && (
            <div className="mt-6 space-y-3 rounded-xl border p-4 animate-in fade-in-0 slide-in-from-bottom-2 duration-300">
              <div className="font-medium">{failure.message}</div>
              <div className="grid gap-2">
                {failure.accounts.map((a) => <Button key={a.id} variant="outline" size="lg" className="justify-start" onClick={() => void run("check", a.id)}>{a.name ?? a.id}</Button>)}
              </div>
            </div>
          )}
          {flag && (
            <div className="mt-6 space-y-3 animate-in fade-in-0 slide-in-from-bottom-2 duration-300">
              <div className="text-sm font-medium">The token needs this permission</div>
              <Permissions flag={flag} />
              <p className="text-sm text-muted-foreground">Open the token in Cloudflare (API Tokens, then Edit), add it, and paste the token again.</p>
            </div>
          )}
        </>
      )}
    </OnboardingShell>
  );
}
