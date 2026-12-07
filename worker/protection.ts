import type { Env } from "./env";
import { DEFAULT_FILTERS, type Filters } from "../shared/types";
import { randomToken } from "./crypto";
import { recordFields } from "./fields";
import { applyFilters, normalizeFilters } from "./filters";
import { stripTags } from "./payload";
import { QueueError, type ContentType, type InboxRow } from "./queue";
import { originAllowed } from "./origins";
import { unseal } from "./secret-box";

/**
 * What stands between a public form and the queue. It applies to posts made with the **ingest key**, which is the one that
 * sits in web pages; agents and MCP are trusted and skip it. Rejected posts are not stored.
 */

export function parseList(json: string | null | undefined): string[] {
  try {
    const v = JSON.parse(json ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function storedFilters(json: string | null | undefined): Filters {
  try {
    return normalizeFilters(JSON.parse(json || "{}"));
  } catch {
    return DEFAULT_FILTERS;
  }
}

async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}), idempotency_key: randomToken(12) }),
    });
    return ((await res.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}

export interface Screened {
  /** The honeypot was filled: answer as if all went well, and keep nothing. */
  discard: boolean;
  /** What to store: as sent, unless a field had to be taken out or cleaned. */
  payload: string;
  /** Where to send the visitor of a plain HTML form (`_redirect`), only ever to an allowed website. */
  redirect: string | null;
}

export async function screen(env: Env, inbox: InboxRow, contentType: ContentType, body: string, ip: string): Promise<Screened> {
  const filters = storedFilters(inbox.filters);
  let record: Record<string, unknown> | null = null;
  if (contentType === "json" || contentType === "form") {
    try {
      const data = JSON.parse(body) as unknown;
      if (data && typeof data === "object" && !Array.isArray(data)) record = { ...(data as Record<string, unknown>) };
    } catch {
      /* createMessage refuses it with a better message */
      return { discard: false, payload: body, redirect: null };
    }
  }

  let changed = false;
  /** Control fields steer the request and are never stored. */
  const take = (name: string): string => {
    const key = record && Object.keys(record).find((k) => k.toLowerCase() === name.toLowerCase());
    if (!record || !key) return "";
    const value = record[key];
    delete record[key];
    changed = true;
    return value === null || value === undefined || value === false ? "" : String(value);
  };
  const turnstileToken = take("cf-turnstile-response");
  const redirectTo = take("_redirect");
  if (inbox.honeypot_field && take(inbox.honeypot_field).trim()) return { discard: true, payload: "", redirect: null };

  if (inbox.turnstile_secret) {
    const secret = await unseal(env, inbox.turnstile_secret, `turnstile:${inbox.id}`);
    if (!secret || !(await verifyTurnstile(secret, turnstileToken, ip))) throw new QueueError(403, "captcha_failed", "Human verification failed");
  }

  if (record) {
    if (filters.allowedFields.length) {
      const allow = new Set(filters.allowedFields.map((f) => f.toLowerCase()));
      for (const key of Object.keys(record)) if (!allow.has(key.toLowerCase())) { delete record[key]; changed = true; }
    }
    if (filters.stripHtml) {
      for (const [key, value] of Object.entries(record)) {
        if (typeof value === "string" && stripTags(value) !== value) { record[key] = stripTags(value).trim(); changed = true; }
      }
    }
  }
  // The field changes are made above, on the real structure; here the filters only judge.
  const fields = record ? recordFields(record) : ([["message", body]] as [string, string][]);
  const verdict = applyFilters(fields, { ...filters, allowedFields: [], stripHtml: false }, { ip, replyToField: "email" });
  // A blank form is noise; an empty JSON object from a script is a fair "ping".
  if (!verdict.ok && !(verdict.code === "empty_payload" && contentType !== "form")) throw new QueueError(422, verdict.code, verdict.message);

  let redirect: string | null = null;
  if (redirectTo) {
    try {
      const url = new URL(redirectTo);
      if (originAllowed(url.origin, parseList(inbox.allowed_origins))) redirect = url.toString();
    } catch {
      /* ignore a bad address */
    }
  }
  return { discard: false, payload: record && changed ? JSON.stringify(record) : body, redirect };
}
