import { request } from "@/lib/api";
import { buildCsv, buildJson, type ExportRow } from "@/lib/csv";

export type ExportFormat = "csv" | "json";
const MAX_ROWS = 250_000;

interface Page { rows: Omit<ExportRow, "inbox_name">[]; next_before: string | null }

/**
 * Pulls every message of these inboxes in pages and builds the file here in the browser (the Worker only pages through
 * rows, so a big export is cheap for it). Reports progress as it goes.
 */
export async function exportMessages(o: {
  inboxes: { id: string; name: string }[]; format: ExportFormat; onProgress?: (done: number) => void;
}): Promise<{ count: number; filename: string }> {
  const rows: ExportRow[] = [];
  for (const inbox of o.inboxes) {
    let before: string | null = null;
    do {
      const p: URLSearchParams = new URLSearchParams({ limit: "1000" });
      if (before) p.set("before", before);
      const page: Page = await request<Page>(`/api/inboxes/${inbox.id}/export?${p}`);
      rows.push(...page.rows.map((r) => ({ ...r, inbox_name: inbox.name })));
      o.onProgress?.(rows.length);
      before = page.next_before;
      if (rows.length >= MAX_ROWS) throw new Error(`That's more than ${MAX_ROWS.toLocaleString()} messages. Export one inbox at a time.`);
    } while (before);
  }

  const text = o.format === "csv" ? buildCsv(rows) : buildJson(rows);
  const blob = new Blob([text], { type: o.format === "csv" ? "text/csv;charset=utf-8" : "application/json" });
  const name = (o.inboxes.length === 1 ? o.inboxes[0].name : "all").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "inbox";
  const filename = `ticketboard-${name}-${new Date().toISOString().slice(0, 10)}.${o.format}`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return { count: rows.length, filename };
}
