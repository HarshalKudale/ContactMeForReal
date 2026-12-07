import { CopyButton } from "@/components/copy-button";
import { Markdown } from "@/components/agents/markdown";
import type { AgentMessage } from "@shared/types";

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

const isScalar = (v: Json) => v === null || typeof v !== "object";
/** An object of plain values (or lists of them) reads best as a table. */
const isFlat = (v: Json): v is Record<string, Json> =>
  !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => isScalar(x) || (Array.isArray(x) && x.every(isScalar)));

const scalar = (v: Json) => (v === null ? "null" : String(v));

function Table({ data }: { data: Record<string, Json> }) {
  return (
    <dl className="divide-y rounded-lg border">
      {Object.entries(data).map(([k, v]) => (
        <div key={k} className="grid grid-cols-[minmax(6rem,30%)_1fr] gap-3 px-3 py-2">
          <dt className="truncate text-muted-foreground" title={k}>{k}</dt>
          <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{Array.isArray(v) ? v.map(scalar).join(", ") : scalar(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Node({ name, value, depth }: { name: string | null; value: Json; depth: number }) {
  const label = name === null ? null : <span className="text-muted-foreground">{name}: </span>;
  if (isScalar(value)) {
    return <div className="[overflow-wrap:anywhere]">{label}<span className={typeof value === "string" ? "text-emerald-700 dark:text-emerald-400" : "text-sky-700 dark:text-sky-400"}>{JSON.stringify(value)}</span></div>;
  }
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value);
  return (
    <details open={depth < 2}>
      <summary className="cursor-pointer select-none">{label}<span className="text-muted-foreground">{Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}</span></summary>
      <div className="ml-1.5 border-l pl-3">{depth < 30 ? entries.map(([k, v]) => <Node key={k} name={k} value={v} depth={depth + 1} />) : "…"}</div>
    </details>
  );
}

/** Flat JSON and forms as a table, nested JSON as a tree, Markdown formatted, text as written. */
export function PayloadView({ message }: { message: AgentMessage }) {
  const { content_type: type, payload } = message;
  let body: React.ReactNode;
  if (type === "markdown") body = <Markdown source={payload} />;
  else if (type === "text") body = <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{payload}</div>;
  else {
    let data: Json | undefined;
    try { data = JSON.parse(payload) as Json; } catch { data = undefined; }
    if (data === undefined) body = <pre className="whitespace-pre-wrap">{payload}</pre>;
    else if (isFlat(data)) body = <Table data={data} />;
    else body = <div className="rounded-lg border bg-muted/30 p-3 font-mono text-[13px]" data-testid="json-tree"><Node name={null} value={data} depth={0} /></div>;
  }
  return (
    <div className="space-y-2">
      {body}
      <div className="flex justify-end"><CopyButton value={payload} label="raw" size="sm" /></div>
    </div>
  );
}
