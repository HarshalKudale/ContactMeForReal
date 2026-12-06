import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { AnalyticsPanel } from "@/components/analytics-panel";
import { MessagesTable } from "@/components/messages-table";
import { useMessages } from "@/lib/api";

export default function Overview() {
  const { data } = useMessages({});
  return (
    <>
      <PageHeader title="Overview" description="What came in lately." />
      <AnalyticsPanel />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div><CardTitle className="text-base">Recent messages</CardTitle></div>
          <Button asChild variant="ghost" size="sm"><Link to="/messages">View all <ArrowRight /></Link></Button>
        </CardHeader>
        <CardContent><MessagesTable messages={(data?.messages ?? []).slice(0, 6)} showMapping /></CardContent>
      </Card>
    </>
  );
}
