import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";

const SENDING = "https://dash.cloudflare.com/?to=/:account/email-service/sending";
const ROUTING = "https://dash.cloudflare.com/?to=/:account/email-service/routing";

function Row({ title, hint, href }: { title: string; hint: string; href: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
      <div className="min-w-0"><div className="text-sm font-medium">{title}</div><div className="text-xs text-muted-foreground">{hint}</div></div>
      <Button asChild size="sm" variant="outline"><a href={href} target="_blank" rel="noreferrer">Open <ExternalLink /></a></Button>
    </div>
  );
}

export function SenderSetupRow() {
  return <Row title="Set up this domain for sending" hint="Cloudflare → Email Sending → Onboard Domain" href={SENDING} />;
}

export function InboxSetupRow() {
  return <Row title="Verify this inbox" hint="Cloudflare → Email Routing → Destination addresses" href={ROUTING} />;
}
