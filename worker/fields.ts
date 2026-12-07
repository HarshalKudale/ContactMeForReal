import { cleanText, flatten, type Fields } from "./payload";
import type { ContentType } from "./queue";

/**
 * A message as a flat list of name and value, which is what alerts, "only when" rules and spam filters work on:
 * the top-level entries of a JSON object or form (nested values as JSON text), otherwise one field called `message`.
 */
export function fieldsOf(contentType: ContentType, payload: string): Fields {
  if (contentType === "json" || contentType === "form") {
    try {
      const data = JSON.parse(payload) as unknown;
      if (data && typeof data === "object" && !Array.isArray(data)) return recordFields(data as Record<string, unknown>);
    } catch {
      /* fall through: show it as it is */
    }
  }
  return [["message", cleanText(payload)]];
}

export const recordFields = (record: Record<string, unknown>): Fields => Object.entries(record).map(([k, v]) => [k, cleanText(flatten(v))]);
