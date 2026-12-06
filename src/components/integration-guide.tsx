import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CodeBlock, CopyButton } from "@/components/copy-button";
import type { Mapping } from "@shared/types";

export function IntegrationGuide({ mapping, baseUrl, apiKey }: { mapping: Mapping; baseUrl: string; apiKey?: string | null }) {
  const url = `${baseUrl}/v1/send/${mapping.slug}`;
  const key = apiKey ?? "cmfr_YOUR_API_KEY";
  const hp = mapping.honeypot_field;

  if (mapping.mode === "server") {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono text-sm"><span className="font-semibold text-primary">POST</span><span className="min-w-0 flex-1 truncate">{url}</span><CopyButton value={url} label="URL" /></div>
        <Tabs defaultValue="curl">
          <TabsList><TabsTrigger value="curl">curl</TabsTrigger><TabsTrigger value="node">Node / Workers</TabsTrigger><TabsTrigger value="python">Python</TabsTrigger></TabsList>
          <TabsContent value="curl"><CodeBlock title="shell" code={`curl -X POST '${url}' \\\n  -H 'Authorization: Bearer ${key}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"name":"Ada","${mapping.reply_to_field || "email"}":"ada@example.com","message":"Hello!"}'`} /></TabsContent>
          <TabsContent value="node"><CodeBlock title="javascript" code={`const res = await fetch("${url}", {\n  method: "POST",\n  headers: {\n    Authorization: \`Bearer \${process.env.CONTACTME_KEY}\`, // keep the key in a server-side secret\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify({ name, ${mapping.reply_to_field || "email"}, message }),\n});\nif (!res.ok) throw new Error((await res.json()).error.message);`} /></TabsContent>
          <TabsContent value="python"><CodeBlock title="python" code={`import os, requests\n\nr = requests.post(\n    "${url}",\n    headers={"Authorization": f"Bearer {os.environ['CONTACTME_KEY']}"},\n    json={"name": "Ada", "${mapping.reply_to_field || "email"}": "ada@example.com", "message": "Hello!"},\n    timeout=10,\n)\nr.raise_for_status()`} /></TabsContent>
        </Tabs>
      </div>
    );
  }

  const html = `<form action="${url}" method="POST">\n  <input name="name" placeholder="Your name" required>\n  <input name="${mapping.reply_to_field || "email"}" type="email" placeholder="Email" required>\n  <textarea name="message" required></textarea>\n${hp ? `\n  <!-- spam trap: leave empty -->\n  <input name="${hp}" tabindex="-1" autocomplete="off" aria-hidden="true"\n         style="position:absolute;left:-9999px">\n` : ""}${mapping.turnstile_enabled ? `\n  <div class="cf-turnstile" data-sitekey="YOUR_SITE_KEY"></div>\n  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>\n` : ""}\n  <button>Send</button>\n</form>`;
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
  const sites = mapping.allowed_origins.map((o) => o.replace(/^https?:\/\//, ""));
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
