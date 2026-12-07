import { useState, type ReactNode } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bot, CircleDot, KeyRound, Plug, SquareTerminal, TextCursorInput, Workflow, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { CodeBlock } from "@/components/copy-button";
import { ConfirmDialog, type Confirm } from "@/components/inbox/confirm-dialog";
import { CopyLine, InboxKeys, useKeys } from "@/components/inbox/keys";
import { TagInput } from "@/components/tag-input";
import { request, useApiMutation } from "@/lib/api";
import { agentPrompt, curlSnippet, fetchSnippet, formSnippet, keyUrl, mcpCommand, mcpConfig, postUrl, type Target } from "@/lib/connect";
import { QUEUE_KEYS, useQueue } from "@/lib/queue";
import { cn } from "@/lib/utils";
import type { Inbox } from "@shared/types";

type Via = "form" | "code" | "automation" | "github" | "agent" | "mcp" | "keys";
const WAYS: { via: Via; title: string; hint: string; icon: LucideIcon }[] = [
  { via: "form", title: "HTML form", hint: "A contact form on a website", icon: TextCursorInput },
  { via: "code", title: "From your code", hint: "curl, scripts, apps", icon: SquareTerminal },
  { via: "automation", title: "Automations", hint: "Zapier, Make, n8n, any webhook", icon: Workflow },
  { via: "github", title: "GitHub", hint: "New and updated issues", icon: CircleDot },
  { via: "agent", title: "Agent prompt", hint: "Let an agent set itself up", icon: Bot },
  { via: "mcp", title: "MCP", hint: "Claude and other clients", icon: Plug },
  { via: "keys", title: "Keys", hint: "Look up or replace", icon: KeyRound },
];

export default function ConnectPage() {
  const { inboxId = "" } = useParams();
  const [params] = useSearchParams();
  const queue = useQueue(inboxId);
  const keys = useKeys(inboxId);
  const via = WAYS.find((w) => w.via === params.get("via"))?.via ?? "form";

  if ((queue.error as { status?: number } | null)?.status === 404) return <Navigate to="/inboxes" replace />;
  const inbox = queue.data?.inbox;
  const target: Target | null = inbox && keys.data
    ? {
        base: window.location.origin, id: inbox.id, name: inbox.name, slug: inbox.slug, honeypot: inbox.honeypot_field,
        ingest: keys.data.ingest_key ?? "<INGEST_KEY>", agent: keys.data.agent_key ?? "<AGENT_KEY>",
      }
    : null;
  const missing = !!keys.data && (!keys.data.ingest_key || !keys.data.agent_key);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-6">
        <header className="space-y-2">
          <Button asChild variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground">
            <Link to={`/inboxes/${inboxId}`}><ArrowLeft />{inbox?.name ?? "Inbox"}</Link>
          </Button>
          <h1 className="text-xl font-semibold">Connect {inbox?.name}</h1>
          <p className="text-sm text-muted-foreground">Use any of these, as many as you like. The snippets already hold this inbox's address and keys.</p>
        </header>

        <div className="grid items-start gap-6 md:grid-cols-[15rem_minmax(0,1fr)]">
          <nav aria-label="Ways to connect" className="grid grid-cols-2 gap-1 md:grid-cols-1">
            {WAYS.map((w) => (
              <Link key={w.via} to={`?via=${w.via}`} replace aria-current={via === w.via ? "page" : undefined}
                className={cn("flex items-start gap-3 rounded-lg border border-transparent px-3 py-2 outline-none hover:bg-muted/50 focus-visible:border-ring", via === w.via && "border-border bg-muted")}>
                <w.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{w.title}</span>
                  <span className="hidden text-xs text-muted-foreground md:block">{w.hint}</span>
                </span>
              </Link>
            ))}
          </nav>

          <div className="min-w-0 space-y-4 text-sm">
            {missing && via !== "keys" && (
              <p className="rounded-lg border p-3">
                This inbox was made before keys could be looked up, so some snippets show a placeholder. <Link className="underline underline-offset-4" to="?via=keys" replace>Replace the keys</Link> to fill them in.
              </p>
            )}
            {!target || !inbox ? <Skeleton className="h-64" /> : <Pane via={via} t={target} inbox={inbox} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function Title({ children, intro }: { children: ReactNode; intro: ReactNode }) {
  return (
    <div className="space-y-1">
      <h2 className="text-base font-semibold">{children}</h2>
      <p className="text-muted-foreground">{intro}</p>
    </div>
  );
}

function Steps({ children }: { children: ReactNode[] }) {
  return (
    <ol className="space-y-4">
      {children.map((step, i) => (
        <li key={i} className="flex gap-3">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums">{i + 1}</span>
          <div className="min-w-0 flex-1 space-y-2 pt-0.5">{step}</div>
        </li>
      ))}
    </ol>
  );
}

/** Which websites may post with JavaScript. Saved as you add them. */
function AllowedSites({ inbox, label, help }: { inbox: Inbox; label: string; help: string }) {
  const [sites, setSites] = useState(inbox.allowed_origins);
  const save = useApiMutation((allowed_origins: string[]) => request(`/api/inboxes/${inbox.id}`, { method: "PATCH", body: { allowed_origins } }), QUEUE_KEYS);
  const change = (next: string[]) => {
    const before = sites;
    setSites(next);
    save.mutate(next, { onSuccess: () => toast.success("Websites saved"), onError: (e) => { setSites(before); toast.error(e.message); } });
  };
  return (
    <Field>
      <FieldLabel htmlFor="allowed-sites">{label}</FieldLabel>
      <TagInput id="allowed-sites" value={sites} onChange={change} max={25} placeholder="https://example.com, then Enter"
        validate={(v) => (/^https?:\/\/(\*\.)?[A-Za-z0-9.-]+(:\d+)?\/?$/.test(v) ? null : "Use scheme and host, e.g. https://example.com")} />
      <FieldDescription>{help}</FieldDescription>
    </Field>
  );
}

const Protection = ({ inboxId }: { inboxId: string }) => (
  <p className="text-muted-foreground">
    Getting spam? Turnstile, filters and a daily limit are under <Link className="text-foreground underline underline-offset-4" to={`/inboxes/${inboxId}?settings=protection`}>Protection</Link>.
  </p>
);

/** Protection meant for web forms also judges anything else that posts with the ingest key. */
function Strict({ inbox }: { inbox: Inbox }) {
  const on = [inbox.turnstile_set && "Turnstile", inbox.filters.requiredFields.length && "required fields", inbox.filters.allowedFields.length && "allowed fields"].filter(Boolean);
  if (!on.length) return null;
  return (
    <p className="rounded-lg border p-3">
      This inbox has {on.join(" and ")} turned on, which would refuse or trim these messages. Change that under <Link className="underline underline-offset-4" to={`/inboxes/${inbox.id}?settings=protection`}>Protection</Link>.
    </p>
  );
}

function Pane({ via, t, inbox }: { via: Via; t: Target; inbox: Inbox }) {
  if (via === "form") {
    return (
      <>
        <Title intro="Paste this into your page. It works without JavaScript, and visitors see a thank-you page.">HTML form</Title>
        <CodeBlock title="HTML" code={formSnippet(t)} />
        <AllowedSites inbox={inbox} label="Your website"
          help='Optional. Other sites are then refused, and you can send visitors to your own page with <input type="hidden" name="_redirect" value="https://example.com/thanks">.' />
        <Protection inboxId={inbox.id} />
      </>
    );
  }
  if (via === "code") {
    return (
      <>
        <Title intro="Send a POST from anything: JSON, form data, Markdown or plain text, up to 64 KiB.">From your code</Title>
        <Strict inbox={inbox} />
        <CodeBlock title="curl" code={curlSnippet(t)} />
        <CodeBlock title="JavaScript" code={fetchSnippet(t)} />
        <p className="text-muted-foreground">A <code>title</code> or <code>subject</code> field names the message. <code>201</code> means it arrived, <code>429</code> means slow down (60 a minute).</p>
        <AllowedSites inbox={inbox} label="Calling from a web page?" help="Browsers only allow the request from websites listed here. Servers and scripts don't need this." />
      </>
    );
  }
  if (via === "automation") {
    return (
      <>
        <Title intro="Add an HTTP request step. In Zapier it is “Webhooks by Zapier” (POST), in Make “HTTP: Make a request”, in n8n the “HTTP Request” node.">Automations</Title>
        <Strict inbox={inbox} />
        <div className="space-y-2">
          <CopyLine label="Method" value="POST" />
          <CopyLine label="URL" value={postUrl(t)} />
          <CopyLine label="Header" value={`Authorization: Bearer ${t.ingest}`} />
        </div>
        <CodeBlock title="Body (JSON)" code={`{\n  "title": "New order",\n  "message": "Order 1042 was placed"\n}`} />
        <div className="space-y-2 border-t pt-4">
          <h3 className="font-medium">Only asks for a webhook URL?</h3>
          <CopyLine label="Webhook URL" value={keyUrl(t)} />
          <p className="text-muted-foreground">The key is in the address, so whoever has it can post here, but not read. Send JSON or form data.</p>
        </div>
      </>
    );
  }
  if (via === "github") {
    return (
      <>
        <Title intro="Each issue event becomes a message, named after the issue.">GitHub issues</Title>
        <Strict inbox={inbox} />
        <Steps>
          {[
            <p>In your repository, open <b>Settings → Webhooks → Add webhook</b>.</p>,
            <><p>Paste this as the <b>Payload URL</b>.</p><CopyLine label="Payload URL" value={keyUrl(t)} /></>,
            <p>Set <b>Content type</b> to <code>application/json</code>, and leave <b>Secret</b> empty: the key in the address is what lets GitHub in.</p>,
            <p>Choose <b>Let me select individual events</b>, tick <b>Issues</b> (and <b>Issue comments</b> if you want them), and untick Pushes.</p>,
            <p>Press <b>Add webhook</b>. GitHub sends a test event, which shows up in the inbox as “GitHub webhook connected”.</p>,
          ]}
        </Steps>
        <p className="text-muted-foreground">Pull requests and discussions work the same way. Events over 64 KiB, or more than 20 a minute, are refused.</p>
      </>
    );
  }
  if (via === "agent") {
    return (
      <>
        <Title intro="Paste this into your agent's instructions. It covers sending messages, claiming work and finishing it.">Agent prompt</Title>
        <p>It contains the agent key, which can read this inbox. Give it only to agents you trust.</p>
        <CodeBlock title="Prompt" code={agentPrompt(t)} wrap />
      </>
    );
  }
  if (via === "mcp") return <Mcp t={t} />;
  return (
    <>
      <Title intro="Both keys of this inbox. Replacing one stops the old one at once.">Keys</Title>
      <InboxKeys inboxId={inbox.id} />
    </>
  );
}

const TOOLS: [string, string][] = [
  ["list_inboxes, list_messages, get_message", "look around"],
  ["claim_next_message", "take the oldest waiting message"],
  ["reply_to_message", "answer on the message"],
  ["ack_message, nack_message", "finish it, or give it back"],
  ["send_message", "post a new one"],
];

function Mcp({ t }: { t: Target }) {
  return (
    <>
      <Title intro="Give an MCP client the inbox as a set of tools.">MCP</Title>
      <CopyLine label="Server URL" value={`${t.base}/mcp`} />
      <CodeBlock title="Claude Code" code={mcpCommand(t, t.agent)} />
      <CodeBlock title="Other clients (JSON config)" code={mcpConfig(t, t.agent)} />
      <ul className="space-y-1">
        {TOOLS.map(([names, what]) => <li key={names}><code className="text-[13px]">{names}</code> <span className="text-muted-foreground">{what}</span></li>)}
      </ul>
      <MasterKey />
    </>
  );
}

/** One key for all of your inboxes, in place of an inbox's agent key. */
function MasterKey() {
  const master = useQuery<{ set: boolean; key: string | null }>({ queryKey: ["master-key"], queryFn: () => request("/api/auth/master-key") });
  const make = useApiMutation(() => request("/api/auth/master-key", { method: "POST" }), [["master-key"]]);
  const revoke = useApiMutation(() => request("/api/auth/master-key", { method: "DELETE" }), [["master-key"]]);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const create = () => make.mutate(undefined as never, { onError: (e) => toast.error(e.message) });
  const set = !!master.data?.set;

  return (
    <div className="space-y-2 border-t pt-4">
      <h3 className="font-medium">Master key</h3>
      <p className="text-muted-foreground">Use it instead of the agent key to reach all your inboxes with one connection.</p>
      {master.data?.key && <CopyLine label="Master key" value={master.data.key} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={!master.data || make.isPending}
          onClick={() => (set ? setConfirm({ title: "Replace the master key?", text: "The current master key stops working immediately.", action: "Replace key", run: create }) : create())}>
          {set ? "Replace master key" : "Create master key"}
        </Button>
        {set && (
          <Button variant="ghost" size="sm" onClick={() => setConfirm({ title: "Revoke the master key?", text: "Anything using it stops working immediately.", action: "Revoke key", run: () => revoke.mutate(undefined as never, { onError: (e) => toast.error(e.message) }) })}>
            Revoke
          </Button>
        )}
      </div>
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
