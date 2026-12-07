import { Fragment, useMemo } from "react";
import { parseMarkdown, type Block, type Inline } from "@/lib/markdown";
import { cn } from "@/lib/utils";

const inline = (nodes: Inline[]) =>
  nodes.map((n, i) => {
    switch (n.type) {
      case "text": return <Fragment key={i}>{n.text}</Fragment>;
      case "br": return <br key={i} />;
      case "code": return <code key={i} className="rounded bg-muted px-1 py-0.5 text-[0.9em]">{n.text}</code>;
      case "strong": return <strong key={i} className="font-semibold">{inline(n.children)}</strong>;
      case "em": return <em key={i}>{inline(n.children)}</em>;
      case "link": return <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2">{inline(n.children)}</a>;
    }
  });

function block(b: Block, i: number) {
  switch (b.type) {
    case "heading": {
      const Tag = `h${Math.min(6, b.level + 2)}` as "h3";
      return <Tag key={i} className={cn("font-semibold", b.level === 1 ? "text-lg" : b.level === 2 ? "text-base" : "text-sm")}>{inline(b.children)}</Tag>;
    }
    case "paragraph": return <p key={i}>{inline(b.children)}</p>;
    case "code": return <pre key={i} className="overflow-x-auto rounded-lg border bg-muted/40 p-3 text-[13px]"><code>{b.text}</code></pre>;
    case "rule": return <hr key={i} />;
    case "quote": return <blockquote key={i} className="space-y-2 border-l-2 pl-3 text-muted-foreground">{b.children.map(block)}</blockquote>;
    case "list": {
      const Tag = b.ordered ? "ol" : "ul";
      return (
        <Tag key={i} className={cn("space-y-1 pl-5", b.ordered ? "list-decimal" : "list-disc")}>
          {b.items.map((item, j) => <li key={j} style={{ marginLeft: `${item.depth * 1.25}rem` }}>{inline(item.children)}</li>)}
        </Tag>
      );
    }
    case "table": return (
      <div key={i} className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead><tr>{b.head.map((c, j) => <th key={j} className="border-b px-2 py-1 font-medium">{inline(c)}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} className="border-b px-2 py-1 align-top">{inline(c)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
}

export function Markdown({ source, className }: { source: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return <div className={cn("space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere]", className)}>{blocks.map(block)}</div>;
}
