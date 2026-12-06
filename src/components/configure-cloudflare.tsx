import { Link, useLocation } from "react-router-dom";
import { Cloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useInstance } from "@/lib/api";
import { cloudflareSetupLink } from "@/lib/nav";

/**
 * Shown wherever something needs the Cloudflare connection. The button goes to Account settings → Cloudflare and
 * remembers this page, so once the token works you land right back here.
 */
export function ConfigureCloudflare({ title = "Connect Cloudflare", note = "Requires a domain on Cloudflare." }: { title?: string; note?: string }) {
  const { pathname, search } = useLocation();
  const { data } = useInstance();
  const reconnect = !!data?.instance.cloudflare.token_unreadable;
  return (
    <div className="flex flex-col gap-4 rounded-lg border border-dashed p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Cloud className="size-5" /></span>
        <div>
          <div className="font-medium">{reconnect ? "Reconnect Cloudflare" : title}</div>
          <p className="text-sm text-muted-foreground">{reconnect ? "The saved token can't be read any more." : note}</p>
        </div>
      </div>
      <Button asChild className="shrink-0"><Link to={cloudflareSetupLink(pathname + search)}>Configure Cloudflare</Link></Button>
    </div>
  );
}
