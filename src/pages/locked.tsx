import { AlertTriangle, ExternalLink } from "lucide-react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeBlock } from "@/components/copy-button";
import { ThemeToggle } from "@/components/theme-toggle";
import type { SessionInfo } from "@shared/types";

export function Locked({ session }: { session: SessionInfo }) {
  return (
    <div className="relative grid min-h-svh place-items-center p-4">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><AlertTriangle className="size-5 text-amber-500" /> Dashboard is locked</CardTitle>
          <CardDescription>For safety the dashboard refuses to open until authentication is configured — a fresh Worker URL is public.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <Alert variant="destructive"><AlertTriangle /><AlertTitle>{session.reason}</AlertTitle></Alert>
          <p className="font-medium">Option 1 — password</p>
          <CodeBlock title="terminal" code={"npx wrangler secret put ADMIN_PASSWORD\n# or: Workers & Pages → contactmeforreal → Settings → Variables and Secrets"} />
          <p className="font-medium">Option 2 — Cloudflare Zero Trust</p>
          <p className="text-muted-foreground">Create a self-hosted Access application for this Worker's hostname, then set the variables <code>ACCESS_TEAM_DOMAIN</code> (e.g. <code>acme.cloudflareaccess.com</code>) and <code>ACCESS_AUD</code> (the application's AUD tag). Keep <code>/v1/*</code> on a Bypass policy so your forms can still post.</p>
          <a className="inline-flex items-center gap-1 text-sm underline underline-offset-2" href="https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-public-app/" target="_blank" rel="noreferrer">Access docs <ExternalLink className="size-3" /></a>
        </CardContent>
      </Card>
    </div>
  );
}
