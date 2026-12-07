import { CodeBlock, CopyButton } from "@/components/copy-button";

/** A key that was just made. It can't be shown again. */
export function SecretLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <code className="min-w-0 flex-1 truncate text-[13px]" data-testid={`secret-${label}`}>{value}</code>
      <CopyButton value={value} label={label} />
    </div>
  );
}

/** Ready-to-paste ways in. Keys we no longer have are left as placeholders. */
export function Snippets({ inboxId, honeypot, ingestKey, agentKey }: { inboxId: string; honeypot: string; ingestKey?: string; agentKey?: string }) {
  const base = window.location.origin;
  const ingest = ingestKey ?? "<INGEST_KEY>";
  const agent = agentKey ?? "<AGENT_KEY>";
  const curl = `curl -X POST ${base}/api/inboxes/${inboxId}/messages \\
  -H "Authorization: Bearer ${ingest}" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"Hello","message":"From curl"}'`;
  const form = `<form action="${base}/api/inboxes/${inboxId}/messages?key=${ingest}" method="POST">
  <input name="subject" placeholder="Subject">
  <input name="email" type="email" placeholder="Email">
  <textarea name="message" required></textarea>${honeypot ? `
  <!-- spam trap: leave hidden and empty -->
  <input name="${honeypot}" tabindex="-1" autocomplete="off" style="display:none">` : ""}
  <button>Send</button>
</form>`;
  const script = `await fetch("${base}/api/inboxes/${inboxId}/messages", {
  method: "POST",
  headers: { Authorization: "Bearer ${ingest}", "Content-Type": "application/json" },
  body: JSON.stringify({ email, message }),
});`;
  const claim = `curl -X POST ${base}/api/inboxes/${inboxId}/claim \\
  -H "Authorization: Bearer ${agent}" \\
  -d '{"worker_id":"agent-1"}'`;
  const mcp = JSON.stringify({ mcpServers: { mailless: { type: "http", url: `${base}/mcp`, headers: { Authorization: `Bearer ${agent}` } } } }, null, 2);
  return (
    <div className="min-w-0 space-y-3">
      <CodeBlock title="Send a message (curl)" code={curl} />
      <CodeBlock title="HTML form (the ingest key can only post)" code={form} />
      <CodeBlock title="From your website with JavaScript (add the site under Protection)" code={script} />
      <CodeBlock title="Agent: claim the next message" code={claim} />
      <CodeBlock title="MCP client config" code={mcp} />
    </div>
  );
}
