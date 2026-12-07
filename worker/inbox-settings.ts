import type { ForwardProvider } from "../shared/types";
import { isEmail, normalizeFilters } from "./filters";
import { parseRules } from "./match";
import { normalizeOrigin } from "./origins";
import { isValidFieldName } from "./payload";
import { parseList, storedFilters } from "./protection";
import { QueueError, type InboxRow } from "./queue";

/** Validation for what an inbox's settings can be changed to. Anything left out of the request stays as it is. */

export const MAX_EMAIL_RECIPIENTS = 10;
const invalid = (field: string, message: string) => new QueueError(400, "validation", message, field);

function wholeNumber(value: unknown, field: string, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) throw invalid(field, `${field} must be a whole number from 0 to ${max}`);
  return value;
}

function list(value: unknown, field: string, max: number): string[] {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string") || value.length > max) throw invalid(field, `${field} must be a list of at most ${max}`);
  return value as string[];
}

export function applyProtection(next: InboxRow, body: Record<string, unknown>): void {
  if (body.allowed_origins !== undefined) {
    const origins = list(body.allowed_origins, "allowed_origins", 25).map((o) => {
      const n = normalizeOrigin(o);
      if (!n) throw invalid("allowed_origins", `"${o}" is not a website address (use https://example.com or https://*.example.com)`);
      return n;
    });
    next.allowed_origins = JSON.stringify([...new Set(origins)]);
  }
  if (body.honeypot_field !== undefined) {
    const name = typeof body.honeypot_field === "string" ? body.honeypot_field.trim() : "";
    if (name && !isValidFieldName(name)) throw invalid("honeypot_field", "That isn't a usable field name");
    next.honeypot_field = name;
  }
  if (body.filters !== undefined) {
    if (!body.filters || typeof body.filters !== "object") throw invalid("filters", "filters must be an object");
    next.filters = JSON.stringify(normalizeFilters({ ...storedFilters(next.filters), ...body.filters }));
  }
  if (body.daily_limit !== undefined) next.daily_limit = wholeNumber(body.daily_limit, "daily_limit", 1_000_000);
  if (body.retention_days !== undefined) next.retention_days = body.retention_days === null ? null : wholeNumber(body.retention_days, "retention_days", 3650);
}

export const EMAIL_KEYS = ["email_enabled", "email_provider", "email_to", "email_from", "email_rules"] as const;

export const emailSettingsOf = (r: InboxRow) => ({
  enabled: !!r.email_enabled,
  provider: (r.email_provider === "resend" ? "resend" : "cloudflare") as ForwardProvider,
  to: parseList(r.email_to),
  from: r.email_from,
});

export function applyEmail(next: InboxRow, body: Record<string, unknown>): void {
  if (body.email_provider !== undefined) {
    if (body.email_provider !== "cloudflare" && body.email_provider !== "resend") throw invalid("email_provider", "email_provider must be cloudflare or resend");
    next.email_provider = body.email_provider;
  }
  if (body.email_to !== undefined) {
    const to = list(body.email_to, "email_to", MAX_EMAIL_RECIPIENTS).map((raw) => {
      const email = raw.trim().toLowerCase();
      if (!isEmail(email)) throw invalid("email_to", `"${email}" is not a valid email address`);
      return email;
    });
    next.email_to = JSON.stringify([...new Set(to)]);
  }
  if (body.email_from !== undefined) {
    const from = typeof body.email_from === "string" ? body.email_from.trim().toLowerCase() : "";
    if (from && !isEmail(from)) throw invalid("email_from", "That sender is not a valid email address");
    next.email_from = from;
  }
  if (body.email_rules !== undefined) {
    const rules = parseRules(body.email_rules);
    if (!rules.ok) throw invalid("email_rules", rules.message);
    next.email_rules = JSON.stringify(rules.rules);
  }
  if (body.email_enabled !== undefined) {
    if (typeof body.email_enabled !== "boolean") throw invalid("email_enabled", "email_enabled must be true or false");
    next.email_enabled = body.email_enabled ? 1 : 0;
  }
  if (next.email_enabled) {
    if (parseList(next.email_to).length === 0) throw invalid("email_to", "Add at least one address, or switch email copies off");
    if (!next.email_from) throw invalid("email_from", "Choose the address the copies are sent from");
  }
}
