import { useState } from "react";
import { ExternalLink, Loader2, ShieldAlert, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, useApiMutation } from "@/lib/api";

/** Paste-a-token connect form (or disconnect button, or a note when the token comes from a Worker secret). */
export function ConnectCloudflare({ source }: { source: "env" | "dashboard" | null }) {
  const [token, setToken] = useState("");
  const invalidate = [["instance"], ["destinations"], ["domains"]];
  const connect = useApiMutation((t: string) => api("/cloudflare/token", { method: "PUT", body: { token: t } }), invalidate);
  const disconnect = useApiMutation(() => api("/cloudflare/token", { method: "DELETE" }), invalidate);

  if (source === "env") {
    return <p className="pt-3 text-xs text-muted-foreground">The token comes from the <code>CF_API_TOKEN</code> Worker secret. Remove that secret (<code>wrangler secret delete CF_API_TOKEN</code>) if you'd rather manage it here.</p>;
  }
  if (source === "dashboard") {
    return (
      <div className="pt-3">
        <Button variant="outline" size="sm" disabled={disconnect.isPending} onClick={async () => {
          try { await disconnect.mutateAsync(undefined as never); toast.success("Cloudflare disconnected"); } catch (e) { toast.error((e as Error).message); }
        }}>{disconnect.isPending ? <Loader2 className="animate-spin" /> : <Unplug />} Disconnect</Button>
      </div>
    );
  }
  return (
    <form className="space-y-3 pt-3 text-sm" onSubmit={async (e) => {
      e.preventDefault();
      try { await connect.mutateAsync(token.trim()); setToken(""); toast.success("Cloudflare connected"); } catch (err) { toast.error((err as Error).message); }
    }}>
      <div className="flex items-center gap-1 text-muted-foreground"><ShieldAlert className="size-4" /> Not connected. Everything works without it; you just type domains and addresses yourself.</div>
      <p className="text-xs text-muted-foreground">Cloudflare doesn't document a one-click sign-in for self-hosted apps, so this uses an API token you create yourself.</p>
      <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
        <li>
          <a className="inline-flex items-center gap-1 underline" href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">Create an API token <ExternalLink className="size-3" /></a>
          {" "}(<i>Create Custom Token</i>) with <b>Account › Email Routing Addresses › Edit</b>, <b>Zone › Zone › Read</b> and <b>Zone › Email Sending › Read</b> (all zones).
        </li>
        <li>Paste it here. It's checked against Cloudflare, then stored in this Worker's D1 database and never sent back to the browser.</li>
      </ol>
      <div className="flex max-w-xl gap-2">
        <Input type="password" autoComplete="off" spellCheck={false} placeholder="Cloudflare API token" value={token} onChange={(e) => setToken(e.target.value)} required />
        <Button type="submit" disabled={connect.isPending || token.trim().length < 20}>{connect.isPending && <Loader2 className="animate-spin" />} Connect</Button>
      </div>
    </form>
  );
}
