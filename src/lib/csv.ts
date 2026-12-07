/** One message as the export endpoint returns it. `payload` is as it was stored; `replies` is JSON text. */
export interface ExportRow {
  id: string;
  inbox_name: string;
  created_at: number;
  updated_at: number;
  status: string;
  source: string | null;
  title: string | null;
  content_type: "json" | "markdown" | "form" | "text";
  payload: string;
  result: string | null;
  replies: string;
}

export const FIXED_COLUMNS = ["received_at", "updated_at", "inbox", "status", "source", "title", "result", "replies", "id"] as const;

/**
 * A spreadsheet runs a cell that starts with = + - @ (or a tab / carriage return) as a formula. Everything in an inbox may
 * have been typed by strangers, so such a cell gets a leading apostrophe and opens as plain text.
 */
export function safeCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** RFC 4180 quoting. */
function quote(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
export const csvCell = (value: unknown): string => quote(safeCell(value === null || value === undefined ? "" : String(value)));

const parsed = (json: string): unknown => {
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return undefined;
  }
};

/** The top-level entries of a JSON or form message; anything else is a single `message` field. */
export function fieldsOf(r: ExportRow): [string, string][] {
  if (r.content_type === "json" || r.content_type === "form") {
    const data = parsed(r.payload);
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return Object.entries(data).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]);
    }
  }
  return [["message", r.payload]];
}

const repliesOf = (r: ExportRow) => (parsed(r.replies) ?? []) as { from: string; type: string; body: string; at: number }[];

const isFixed = (name: string) => (FIXED_COLUMNS as readonly string[]).includes(name);
const column = (field: string) => (isFixed(field) ? `field:${field}` : field);

/** A CSV with UTF-8 BOM (so Excel reads accents correctly), CRLF rows, and one column per field name seen. */
export function buildCsv(rows: ExportRow[]): string {
  const seen = new Set<string>();
  for (const r of rows) for (const [k] of fieldsOf(r)) seen.add(column(k)); // a field can't shadow a fixed column
  const cols = [...seen];
  const lines = [[...FIXED_COLUMNS, ...cols].map(csvCell).join(",")];
  for (const r of rows) {
    const byColumn = new Map(fieldsOf(r).map(([k, v]) => [column(k), v]));
    const fixed = [
      new Date(r.created_at).toISOString(), new Date(r.updated_at).toISOString(), r.inbox_name, r.status, r.source, r.title, r.result,
      repliesOf(r).map((x) => `${x.from}: ${x.body}`).join("\n"), r.id,
    ];
    lines.push([...fixed, ...cols.map((c) => byColumn.get(c) ?? "")].map(csvCell).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export function buildJson(rows: ExportRow[]): string {
  const messages = rows.map((r) => ({
    id: r.id, inbox: r.inbox_name, received_at: new Date(r.created_at).toISOString(), updated_at: new Date(r.updated_at).toISOString(),
    status: r.status, source: r.source, title: r.title, content_type: r.content_type,
    payload: r.content_type === "json" || r.content_type === "form" ? (parsed(r.payload) ?? r.payload) : r.payload,
    result: r.result,
    replies: repliesOf(r).map((x) => ({ ...x, at: new Date(x.at).toISOString() })),
  }));
  return JSON.stringify({ exported_at: new Date().toISOString(), count: messages.length, messages }, null, 2);
}
