import type { MessageRecord } from "@shared/types";

const field = (m: MessageRecord, re: RegExp) => m.payload.find(([k, v]) => re.test(k) && v.trim())?.[1].trim() ?? "";

/** Who a message is from, as far as the form told us: the name field, and the visitor's email (the reply-to). */
export function senderOf(m: MessageRecord): { name: string; email: string; label: string } {
  const email = m.reply_to ?? field(m, /e-?mail/i);
  const name = field(m, /^(full[ _-]?)?name$/i) || [field(m, /^first[ _-]?name$/i), field(m, /^last[ _-]?name$/i)].filter(Boolean).join(" ");
  return { name, email, label: name || email || "Anonymous" };
}

/** The visitor's actual message: the usual field names first, otherwise the longest value. */
export function bodyOf(m: MessageRecord): string {
  const named = field(m, /^(message|body|text|report|summary|comments?|details|question|feedback|description|content|markdown)$/i);
  if (named) return named;
  return m.payload.map(([, v]) => v).sort((a, b) => b.length - a.length)[0] ?? "";
}

export const snippetOf = (m: MessageRecord, max = 140) => bodyOf(m).replace(/\s+/g, " ").slice(0, max);

/** Two letters for the avatar. */
export function initials(label: string): string {
  const parts = label.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** A stable hue from a string, so each person/inbox keeps its colour. */
export function hueOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

/** Gmail-style: time today, "Mon 3" this week, otherwise the date. */
export function listTime(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const days = (now.getTime() - ms) / 86400_000;
  if (days < 6) return d.toLocaleDateString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).replace(",", "");
  return d.toLocaleDateString(undefined, d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" });
}

export const fullTime = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });

/** The subject without a leading "[Inbox name] ", which the inbox label already says (it stays in the forwarded email). */
export function displaySubject(m: MessageRecord): string {
  const prefix = m.inbox_name ? `[${m.inbox_name}] ` : "";
  return prefix && m.subject.startsWith(prefix) ? m.subject.slice(prefix.length) : m.subject;
}
