import { Link } from "react-router-dom";
import { ArrowRight, Globe, KeyRound, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { useMappings, timeAgo } from "@/lib/api";

export default function Mappings() {
  const { data, isLoading } = useMappings();
  return (
    <>
      <PageHeader
        title="Mappings"
        description="One mapping per workflow: its own sender, receiver, callers and filters."
        actions={<Button asChild><Link to="/mappings/new"><Plus /> New mapping</Link></Button>}
      />
      {isLoading ? <div className="grid gap-4 md:grid-cols-2">{[0, 1].map((i) => <Skeleton key={i} className="h-44" />)}</div> : null}
      {data && data.mappings.length === 0 && (
        <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-muted-foreground">No mappings yet.</p>
          <Button asChild><Link to="/mappings/new"><Plus /> Create your first mapping</Link></Button>
        </CardContent></Card>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {data?.mappings.map((m) => {
          const total = m.stats.sent + m.stats.failed + m.stats.filtered + m.stats.honeypot;
          return (
            <Card key={m.id} className="transition-colors hover:border-primary/50">
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><CardTitle className="truncate">{m.name}</CardTitle><CardDescription className="truncate font-mono text-xs">/v1/send/{m.slug}</CardDescription></div>
                  <div className="flex shrink-0 gap-1.5">
                    <Badge variant="outline" className="gap-1">{m.mode === "server" ? <KeyRound className="size-3" /> : <Globe className="size-3" />}{m.mode}</Badge>
                    <Badge variant={m.status === "active" ? "secondary" : "outline"}>{m.status}</Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="grid grid-cols-[64px_1fr] gap-y-1">
                  <span className="text-muted-foreground">From</span><span className="truncate">{m.sender_email}</span>
                  <span className="text-muted-foreground">To</span><span className="truncate">{m.receiver_email}</span>
                </div>
                <div className="flex gap-4 text-xs text-muted-foreground">
                  <span><b className="text-foreground">{m.stats.sent}</b> sent</span>
                  <span><b className="text-foreground">{m.stats.failed}</b> failed</span>
                  <span><b className="text-foreground">{m.stats.filtered + m.stats.honeypot}</b> blocked</span>
                  <span className="ml-auto">{total ? `last ${timeAgo(m.stats.last_at)}` : "no traffic yet"}</span>
                </div>
              </CardContent>
              <CardFooter><Button asChild variant="ghost" size="sm" className="ml-auto"><Link to={`/mappings/${m.id}`}>Open <ArrowRight /></Link></Button></CardFooter>
            </Card>
          );
        })}
      </div>
    </>
  );
}
