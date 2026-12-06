import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Activity, AlertTriangle, CheckCircle2, Clock, Filter, ShieldBan } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { useAnalytics } from "@/lib/api";

const config = {
  sent: { label: "Sent", color: "var(--chart-1)" },
  filtered: { label: "Filtered", color: "var(--chart-3)" },
  honeypot: { label: "Honeypot", color: "var(--chart-4)" },
  failed: { label: "Failed", color: "var(--chart-2)" },
} satisfies ChartConfig;

const ranges = [["24h", "24 h"], ["7d", "7 days"], ["30d", "30 days"], ["90d", "90 days"]] as const;

function Stat({ icon: Icon, label, value, hint, tone }: { icon: typeof Activity; label: string; value: string; hint?: string; tone?: string }) {
  return (
    <Card size="sm">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardDescription>{label}</CardDescription>
        <Icon className="size-4" style={{ color: tone }} />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold tabular-nums">{value}</div>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

function tickLabel(bucket: string, granularity: "hour" | "day") {
  if (granularity === "hour") return bucket.slice(11, 16);
  const d = new Date(bucket + "T00:00:00Z");
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

export function AnalyticsPanel({ mappingId, showBreakdown = true }: { mappingId?: string; showBreakdown?: boolean }) {
  const [range, setRange] = useState("7d");
  const { data, isLoading } = useAnalytics(range, mappingId);
  const a = data?.analytics;
  const t = a?.totals;
  const rate = t && t.sent + t.failed > 0 ? Math.round((t.sent / (t.sent + t.failed)) * 100) : null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Activity</h2>
        <ToggleGroup type="single" variant="outline" size="sm" value={range} onValueChange={(v) => v && setRange(v)}>
          {ranges.map(([v, l]) => <ToggleGroupItem key={v} value={v}>{l}</ToggleGroupItem>)}
        </ToggleGroup>
      </div>

      {isLoading || !a || !t ? (
        <div className="space-y-4"><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-72" /></div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat icon={Activity} label="Submissions" value={t.total.toLocaleString()} hint={`last ${ranges.find((r) => r[0] === range)?.[1]}`} />
            <Stat icon={CheckCircle2} label="Delivered" value={t.sent.toLocaleString()} hint={rate === null ? "no deliveries yet" : `${rate}% delivery rate`} tone="var(--chart-1)" />
            <Stat icon={AlertTriangle} label="Failed" value={t.failed.toLocaleString()} hint={t.failed ? "check Messages for the error" : "all good"} tone="var(--chart-2)" />
            <Stat icon={ShieldBan} label="Blocked" value={(t.filtered + t.honeypot).toLocaleString()} hint={`${t.honeypot} honeypot · ${t.filtered} filtered`} tone="var(--chart-3)" />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Submissions over time</CardTitle>
              <CardDescription className="flex items-center gap-1"><Clock className="size-3" /> UTC{t.avg_duration_ms ? ` · avg delivery ${t.avg_duration_ms} ms` : ""}</CardDescription>
            </CardHeader>
            <CardContent>
              <ChartContainer config={config} className="h-64 w-full">
                <AreaChart data={a.series} margin={{ left: 0, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="bucket" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={(b) => tickLabel(b, a.granularity)} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} />
                  <ChartTooltip content={<ChartTooltipContent indicator="dot" labelFormatter={(b) => tickLabel(String(b), a.granularity)} />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  {(["sent", "filtered", "honeypot", "failed"] as const).map((k) => (
                    <Area key={k} dataKey={k} type="monotone" stackId="1" stroke={`var(--color-${k})`} fill={`var(--color-${k})`} fillOpacity={0.35} />
                  ))}
                </AreaChart>
              </ChartContainer>
            </CardContent>
          </Card>

          {showBreakdown && (
            <div className="grid gap-4 lg:grid-cols-2">
              {!mappingId && (
                <Card>
                  <CardHeader><CardTitle className="text-base">By mapping</CardTitle><CardDescription>Outcome per mapping</CardDescription></CardHeader>
                  <CardContent>
                    {a.by_mapping.every((m) => m.sent + m.failed + m.filtered + m.honeypot === 0) ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">No submissions in this period.</p>
                    ) : (
                      <ChartContainer config={config} className="h-60 w-full">
                        <BarChart data={a.by_mapping} layout="vertical" margin={{ left: 8 }}>
                          <CartesianGrid horizontal={false} />
                          <YAxis dataKey="name" type="category" tickLine={false} axisLine={false} width={120} tickFormatter={(s: string) => (s.length > 18 ? s.slice(0, 17) + "…" : s)} />
                          <XAxis type="number" allowDecimals={false} hide />
                          <ChartTooltip content={<ChartTooltipContent />} />
                          {(["sent", "filtered", "honeypot", "failed"] as const).map((k) => <Bar key={k} dataKey={k} stackId="a" fill={`var(--color-${k})`} barSize={22} radius={2} />)}
                        </BarChart>
                      </ChartContainer>
                    )}
                  </CardContent>
                </Card>
              )}
              <Card className={mappingId ? "lg:col-span-1" : ""}>
                <CardHeader><CardTitle className="text-base">Where submissions come from</CardTitle><CardDescription>Top origins and countries</CardDescription></CardHeader>
                <CardContent className="space-y-5">
                  <Ranked title="Origins" rows={a.top_origins.map((o) => [o.origin.replace(/^https?:\/\//, ""), o.count])} />
                  <Ranked title="Countries" rows={a.top_countries.map((o) => [o.country, o.count])} />
                  {a.errors.length > 0 && <Ranked title="Errors & block reasons" icon={<Filter className="size-3" />} rows={a.errors.map((o) => [o.code, o.count])} />}
                </CardContent>
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Ranked({ title, rows, icon }: { title: string; rows: [string, number][]; icon?: React.ReactNode }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-1 text-xs font-medium uppercase text-muted-foreground">{icon}{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : rows.map(([k, n]) => (
        <div key={k} className="space-y-1">
          <div className="flex justify-between text-sm"><span className="truncate font-mono text-[13px]">{k}</span><span className="tabular-nums text-muted-foreground">{n}</span></div>
          <Progress value={(n / max) * 100} className="h-1" />
        </div>
      ))}
    </div>
  );
}
