import type { AgentMessage, QueueStatus } from "@shared/types";

/**
 * The board's columns are fetched separately, so just after a message moves it can be in two of them (or a count can lag
 * behind the cards). Each message is kept only where its newest copy says it is, and a column that was loaded in full is
 * counted from its cards.
 */
export function reconcile(
  loaded: Partial<Record<QueueStatus, AgentMessage[]>>,
  serverCounts: Record<QueueStatus, number>,
  pageSize: number,
): { columns: Record<QueueStatus, AgentMessage[]>; counts: Record<QueueStatus, number> } {
  const newest = new Map<string, AgentMessage>();
  for (const list of Object.values(loaded)) {
    for (const m of list) {
      const seen = newest.get(m.id);
      if (!seen || m.updated_at >= seen.updated_at) newest.set(m.id, m);
    }
  }
  const columns: Record<QueueStatus, AgentMessage[]> = { unread: [], claimed: [], failed: [], done: [] };
  const counts = { ...serverCounts };
  for (const status of Object.keys(columns) as QueueStatus[]) {
    const list = loaded[status];
    if (!list) continue;
    columns[status] = list.filter((m) => newest.get(m.id) === m);
    if (list.length < pageSize) counts[status] = columns[status].length;
  }
  return { columns, counts };
}

/** One readable line for the list: values for JSON and forms, prose without Markdown marks otherwise. */
export function previewOf(m: Pick<AgentMessage, "content_type" | "payload" | "title">): string {
  let text = m.payload;
  if (m.content_type === "json" || m.content_type === "form") {
    try {
      const data = JSON.parse(m.payload) as unknown;
      if (data && typeof data === "object" && !Array.isArray(data)) {
        text = Object.entries(data)
          .filter(([, v]) => v !== m.title)
          .map(([k, v]) => `${k}: ${v !== null && typeof v === "object" ? JSON.stringify(v) : String(v)}`)
          .join(" · ");
      }
    } catch {
      /* show it as it is */
    }
  } else if (m.content_type === "markdown") {
    text = text.replace(/^\s{0,3}(#{1,6}|[-*+>])\s+/gm, "").replace(/\*\*|`/g, "");
    if (m.title && text.trimStart().startsWith(m.title)) text = text.trimStart().slice(m.title.length);
  }
  return text.slice(0, 200).replace(/\s+/g, " ").trim();
}
