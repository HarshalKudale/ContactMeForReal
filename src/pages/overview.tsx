import { Link } from "react-router-dom";
import { ArrowRight, Plug } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { AnalyticsPanel } from "@/components/analytics-panel";
import { MessagesTable } from "@/components/messages-table";
import { useInstance, useMessages } from "@/lib/api";

export default function Overview() {
  const { data } = useMessages({});
  const { data: instance } = useInstance();
  return (
    <>
      <PageHeader title="Overview" description="Everything flowing through your mappings." />
      {instance && !instance.instance.cloudflare.token_configured && (
        <Alert><Plug /><AlertTitle>Cloudflare isn't connected</AlertTitle>
          <AlertDescription>Connect it to pick sender domains and verified inboxes from your account instead of typing them. <Link className="underline" to="/setup">Open setup</Link></AlertDescription></Alert>
      )}
      <AnalyticsPanel />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div><CardTitle className="text-base">Recent messages</CardTitle><CardDescription>Latest submissions across all mappings</CardDescription></div>
          <Button asChild variant="ghost" size="sm"><Link to="/messages">View all <ArrowRight /></Link></Button>
        </CardHeader>
        <CardContent><MessagesTable messages={(data?.messages ?? []).slice(0, 6)} showMapping /></CardContent>
      </Card>
    </>
  );
}
