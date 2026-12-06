import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CodeBlock, CopyButton } from "@/components/copy-button";
import type { Inbox } from "@shared/types";

/** A self-contained brief for an AI agent: where to post, how to authenticate, what to send, and how to confirm it works. */
export function agentPrompt({ name, url, key }: { name: string; url: string; key: string }): string {
  return `You can notify me through a MailLess inbox called "${name}". Set up a notification hook in your own configuration that sends an HTTP POST there when you finish a task, hit an error, or need my attention.

ENDPOINT
POST ${url}

AUTHENTICATION
Send this header with every request:
  Authorization: Bearer ${key}
The key is a secret. Keep it in your secret store or an environment variable (for example MAILLESS_KEY). Never print it, log it or commit it.

REQUEST
Content-Type: application/json, with a JSON object as the body. Fields:
  title    short headline, shown as the subject (always include it)
  message  the details, as plain text
  status   one of: ok, warn, error (shown as a coloured badge)
  source   who is sending, e.g. your own name
Any other fields (strings, numbers, nested objects) are kept and shown too. Keep the body under 64 KB and use at most 50 top-level fields.

EXAMPLE
curl -X POST '${url}' \
  -H 'Authorization: Bearer ${key}' \
  -H 'Content-Type: application/json' \
  -d '{"title":"Task finished","message":"Imported 120 records, 0 errors.","status":"ok","source":"my-agent"}'

RESPONSES
  200 {"ok":true,"id":"..."}  delivered, nothing more to do
  401 / 403                    the key is wrong or revoked: stop and tell me
  422                          a rule rejected the message: read error.message, fix the body
  429                          too many requests: wait for the Retry-After header, then retry
  network error or 5xx         retry up to 3 times with a short backoff, then give up quietly

WHEN TO SEND
Send when something is finished, when something failed and needs a human, or for a short daily summary. This is my inbox, not a log: group related updates into one message and don't send routine progress.

FIRST STEP
Send one test message now ("title": "Notifications connected") and tell me whether it was delivered.`;
}

export function IntegrationGuide({ inbox, baseUrl, apiKey }: { inbox: Inbox; baseUrl: string; apiKey?: string | null }) {
  const url = `${baseUrl}/v1/send/${inbox.slug}`;
  const key = apiKey ?? "cmfr_YOUR_API_KEY";
  const hp = inbox.honeypot_field;

  if (inbox.mode === "server") {
    const prompt = agentPrompt({ name: inbox.name, url, key });
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono text-sm"><span className="font-semibold text-primary">POST</span><span className="min-w-0 flex-1 truncate">{url}</span><CopyButton value={url} label="URL" /></div>
        <Tabs defaultValue={inbox.kind === "webhook" ? "agent" : "curl"}>
          <TabsList><TabsTrigger value="agent">Agent prompt</TabsTrigger><TabsTrigger value="curl">curl</TabsTrigger><TabsTrigger value="node">Node / Workers</TabsTrigger><TabsTrigger value="python">Python</TabsTrigger></TabsList>
          <TabsContent value="agent" className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Paste this into your AI agent's instructions (or its system prompt) and it will set up its own notifications to this inbox.
              {apiKey ? " It already contains your new key." : " Create a send key below and the prompt fills it in; until then it shows a placeholder."}
              {" "}The key is a secret, so keep the prompt private.
            </p>
            <CodeBlock title="prompt for your agent" code={prompt} />
          </TabsContent>
          <TabsContent value="curl"><CodeBlock title="shell" code={`curl -X POST '${url}' \\\n  -H 'Authorization: Bearer ${key}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"title":"Nightly report","message":"All 42 checks passed.","status":"ok"}'`} /></TabsContent>
          <TabsContent value="node"><CodeBlock title="javascript" code={`const res = await fetch("${url}", {\n  method: "POST",\n  headers: {\n    Authorization: \`Bearer \${process.env.CONTACTME_KEY}\`, // keep the key in a server-side secret\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify({ title: "Nightly report", message: "All 42 checks passed.", status: "ok" }),\n});\nif (!res.ok) throw new Error((await res.json()).error.message);`} /></TabsContent>
          <TabsContent value="python"><CodeBlock title="python" code={`import os, requests\n\nr = requests.post(\n    "${url}",\n    headers={"Authorization": f"Bearer {os.environ['CONTACTME_KEY']}"},\n    json={"title": "Nightly report", "message": "All 42 checks passed.", "status": "ok"},\n    timeout=10,\n)\nr.raise_for_status()`} /></TabsContent>
        </Tabs>
      </div>
    );
  }

  const html = `<form action="${url}" method="POST">\n  <input name="name" placeholder="Your name" required>\n  <input name="${inbox.reply_to_field || "email"}" type="email" placeholder="Email" required>\n  <textarea name="message" required></textarea>\n${hp ? `\n  <!-- spam trap: leave empty -->\n  <input name="${hp}" tabindex="-1" autocomplete="off" aria-hidden="true"\n         style="position:absolute;left:-9999px">\n` : ""}${inbox.turnstile_enabled ? `\n  <div class="cf-turnstile" data-sitekey="YOUR_SITE_KEY"></div>\n  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>\n` : ""}\n  <button>Send</button>\n</form>`;
  const js = `const form = document.querySelector("form");
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    const res = await fetch("${url}", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const data = await res.json();
    if (data.ok) {
      form.reset();
      alert("Thanks! Your message was sent.");
    } else {
      alert(data.error.message);
    }
  } catch {
    alert("Couldn't send your message. Please try again.");
  }
  button.disabled = false;
});`;
  const sites = inbox.allowed_origins.map((o) => o.replace(/^https?:\/\//, ""));
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono text-sm"><span className="font-semibold text-primary">POST</span><span className="min-w-0 flex-1 truncate">{url}</span><CopyButton value={url} label="URL" /></div>
      {sites.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>Works on</span>
          {sites.map((x) => <span key={x} className="rounded-md border bg-muted px-2 py-0.5 font-medium text-foreground">{x}</span>)}
        </div>
      )}
      <Tabs defaultValue="fetch">
        <TabsList><TabsTrigger value="fetch">fetch()</TabsTrigger><TabsTrigger value="html">Plain HTML form</TabsTrigger></TabsList>
        <TabsContent value="fetch"><CodeBlock title="javascript" code={js} /></TabsContent>
        <TabsContent value="html"><CodeBlock title="html" code={html} /></TabsContent>
      </Tabs>
    </div>
  );
}
