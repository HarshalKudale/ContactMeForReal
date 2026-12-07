/**
 * A small Markdown reader for message payloads and replies, which are written by strangers and agents.
 *
 * It only produces a tree that the UI turns into React elements: no HTML is ever generated or interpreted, links are
 * limited to http(s), and images become links (nothing is fetched just by opening a message). It covers headings,
 * paragraphs, fenced and inline code, bold, italic, links, lists, quotes, rules and tables. Everything else stays text.
 * Single line breaks are kept, as in chat and issue comments.
 */
export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "br" }
  | { type: "strong" | "em"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "heading"; level: number; children: Inline[] }
  | { type: "paragraph"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "list"; ordered: boolean; items: { depth: number; children: Inline[] }[] }
  | { type: "quote"; children: Block[] }
  | { type: "table"; head: Inline[][]; rows: Inline[][][] }
  | { type: "rule" };

const MAX_DEPTH = 4;

export function safeHref(raw: string): string | null {
  const url = raw.trim();
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : null;
}

export function parseInline(source: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push({ type: "text", text: plain });
    plain = "";
  };
  // Once a closing mark isn't found it never will be further on: remembering that keeps hostile input linear.
  const missing = new Set<string>();
  const find = (mark: string, from: number) => {
    if (missing.has(mark)) return -1;
    const at = source.indexOf(mark, from);
    if (at < 0) missing.add(mark);
    return at;
  };

  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === "\n") {
      flush();
      out.push({ type: "br" });
      i++;
      continue;
    }
    if (c === "\\" && /[\\`*_[\]()#!>-]/.test(source[i + 1] ?? "")) {
      plain += source[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      const end = find("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: "code", text: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (depth < MAX_DEPTH && (c === "*" || c === "_")) {
      const mark = source[i + 1] === c ? c + c : c;
      // `_` inside a word (snake_case) is just an underscore.
      const opens = !/\s/.test(source[i + mark.length] ?? " ") && !(c === "_" && /\w/.test(source[i - 1] ?? ""));
      const end = opens ? find(mark, i + mark.length + 1) : -1;
      if (end > 0 && !/\s/.test(source[end - 1]) && !(c === "_" && /\w/.test(source[end + mark.length] ?? ""))) {
        flush();
        out.push({ type: mark.length === 2 ? "strong" : "em", children: parseInline(source.slice(i + mark.length, end), depth + 1) });
        i = end + mark.length;
        continue;
      }
      plain += mark;
      i += mark.length;
      continue;
    }
    if (depth < MAX_DEPTH && (c === "[" || (c === "!" && source[i + 1] === "["))) {
      const start = c === "!" ? i + 2 : i + 1;
      const mid = find("](", start);
      const end = mid < 0 ? -1 : find(")", mid + 2);
      if (end > 0 && mid - start <= 500) {
        const href = safeHref(source.slice(mid + 2, end).split(" ")[0]);
        if (href) {
          flush();
          const label = source.slice(start, mid) || href;
          out.push({ type: "link", href, children: parseInline(label, depth + 1) });
          i = end + 1;
          continue;
        }
      }
    }
    if (c === "h" && depth < MAX_DEPTH && !/\w/.test(source[i - 1] ?? "")) {
      const url = /^https?:\/\/[^\s<>()[\]"'`]+/i.exec(source.slice(i, i + 2048))?.[0].replace(/[.,;:!?*_]+$/, "");
      if (url && safeHref(url)) {
        flush();
        out.push({ type: "link", href: url, children: [{ type: "text", text: url }] });
        i += url.length;
        continue;
      }
    }
    plain += c;
    i++;
  }
  flush();
  return out;
}

const FENCE = /^\s{0,3}(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => parseInline(c.trim()));

export function parseMarkdown(source: string, depth = 0): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n")) });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line)?.[1];
    if (fence) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) code.push(lines[i]);
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: heading[1].length, children: parseInline(heading[2].trim()) });
      continue;
    }
    if (RULE.test(line)) {
      flush();
      blocks.push({ type: "rule" });
      continue;
    }
    if (QUOTE.test(line) && depth < MAX_DEPTH) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) quoted.push(lines[i].replace(QUOTE, ""));
      i--;
      blocks.push({ type: "quote", children: parseMarkdown(quoted.join("\n"), depth + 1) });
      continue;
    }
    if (line.includes("|") && TABLE_DIVIDER.test(lines[i + 1] ?? "") && (lines[i + 1] ?? "").includes("|")) {
      flush();
      const head = cells(line);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) rows.push(cells(lines[i]));
      i--;
      blocks.push({ type: "table", head, rows });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      flush();
      const ordered = /\d/.test(item[2]);
      const items: { depth: number; children: Inline[] }[] = [];
      for (; i < lines.length; i++) {
        const next = ITEM.exec(lines[i]);
        if (!next) break;
        items.push({ depth: Math.min(3, Math.floor(next[1].length / 2)), children: parseInline(next[3]) });
      }
      i--;
      blocks.push({ type: "list", ordered, items });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}
