import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CodeBlock, CopyButton } from "@/components/copy-button";
import type { Mapping } from "@shared/types";

export function IntegrationGuide({ mapping, baseUrl, apiKey }: { mapping: Mapping; baseUrl: string; apiKey?: string | null }) {
  const url = `${baseUrl}/v1/send/${mapping.slug}`;
  const key = apiKey ?? "cmfr_YOUR_API_KEY";
  const hp = mapping.honeypot_field;
  const origin = mapping.allowed_origins[0] ?? "https://your-site.com";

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

  const html = `<form action="${url}" method="POST">\n  <input name="name" placeholder="Your name" required>\n  <input name="${mapping.reply_to_field || "email"}" type="email" placeholder="Email" required>\n  <textarea name="message" required></textarea>\n${hp ? `\n  <!-- honeypot: hidden from humans, bots fill it -->\n  <input name="${hp}" tabindex="-1" autocomplete="off" aria-hidden="true"\n         style="position:absolute;left:-9999px">\n` : ""}${mapping.turnstile_enabled ? `\n  <div class="cf-turnstile" data-sitekey="YOUR_SITE_KEY"></div>\n  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>\n` : ""}\n  <input type="hidden" name="_redirect" value="${origin}/thanks">\n  <button>Send</button>\n</form>`;
  const js = `const form = document.querySelector("form");\nform.addEventListener("submit", async (e) => {\n  e.preventDefault();\n  const res = await fetch("${url}", {\n    method: "POST",\n    headers: { "Content-Type": "application/json" },\n    body: JSON.stringify(Object.fromEntries(new FormData(form))),\n  });\n  const data = await res.json();\n  if (!data.ok) alert(data.error.message);   // 422 messages are safe to show\n});`;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono text-sm"><span className="font-semibold text-primary">POST</span><span className="min-w-0 flex-1 truncate">{url}</span><CopyButton value={url} label="URL" /></div>
      <Tabs defaultValue="html">
        <TabsList><TabsTrigger value="html">Plain HTML form</TabsTrigger><TabsTrigger value="fetch">fetch()</TabsTrigger></TabsList>
        <TabsContent value="html"><CodeBlock title="html" code={html} /><p className="mt-2 text-xs text-muted-foreground"><code>_redirect</code> must be on an allowed origin; without it visitors see a small “Thanks” page.</p></TabsContent>
        <TabsContent value="fetch"><CodeBlock title="javascript" code={js} /></TabsContent>
      </Tabs>
    </div>
  );
}
