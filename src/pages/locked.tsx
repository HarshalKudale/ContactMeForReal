import { AlertTriangle, ExternalLink } from "lucide-react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ThemeToggle } from "@/components/theme-toggle";
import type { SessionInfo } from "@shared/types";

export function Locked({ session }: { session: SessionInfo }) {
  return (
    <div className="relative grid min-h-svh place-items-center p-4">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><AlertTriangle className="size-5 text-amber-500" /> Dashboard is locked</CardTitle>
          <CardDescription>Set a password to continue.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <Alert variant="destructive"><AlertTriangle /><AlertTitle>{session.reason}</AlertTitle></Alert>
                    <p className="text-muted-foreground">Add a secret named <code>ADMIN_PASSWORD</code> (12+ characters), then reload.</p>
          <a className="inline-flex items-center gap-1 text-sm underline underline-offset-2" href={`https://dash.cloudflare.com/?to=/:account/workers/services/view/${encodeURIComponent(location.hostname.split(".")[0])}/production/settings`} target="_blank" rel="noreferrer">Open settings <ExternalLink className="size-3" /></a>
          
        </CardContent>
      </Card>
    </div>
  );
}
