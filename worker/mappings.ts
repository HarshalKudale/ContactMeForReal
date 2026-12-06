import type { Env } from "./env";
import type { ApiKey, Filters, Mapping, MappingMode, MappingWithStats } from "../shared/types";
import { DEFAULT_FILTERS } from "../shared/types";
import { isEmail, normalizeFilters } from "./filters";
import { normalizeOrigin } from "./origins";
import { isValidFieldName } from "./payload";

export interface MappingRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  status: "active" | "paused";
  mode: MappingMode;
  sender_email: string;
  sender_name: string;
  sender_domain: string;
  receiver_email: string;
  subject_template: string;
  reply_to_field: string;
  allowed_origins: string;
  honeypot_field: string;
  turnstile_secret: string;
  filters: string;
  rate_limit_max: number;
  rate_limit_window: number;
  daily_limit: number;
  retention_days: number | null;
  verified_at: number;
  created_at: number;
  updated_at: number;
}

export type InternalMapping = Mapping & { _turnstile_secret: string };

function parseJson<T>(s: string, fallback: T): T {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export function rowToMapping(r: MappingRow): InternalMapping {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    status: r.status,
    mode: r.mode,
    sender_email: r.sender_email,
    sender_name: r.sender_name,
    sender_domain: r.sender_domain,
    receiver_email: r.receiver_email,
    subject_template: r.subject_template,
    reply_to_field: r.reply_to_field,
    allowed_origins: parseJson<string[]>(r.allowed_origins, []),
    honeypot_field: r.honeypot_field,
    turnstile_secret: r.turnstile_secret ? "••••" + r.turnstile_secret.slice(-4) : "",
    turnstile_enabled: !!r.turnstile_secret,
    filters: normalizeFilters(parseJson<Partial<Filters>>(r.filters, DEFAULT_FILTERS)),
    rate_limit_max: r.rate_limit_max,
    rate_limit_window: r.rate_limit_window,
    daily_limit: r.daily_limit,
    retention_days: r.retention_days,
    verified_at: r.verified_at,
    created_at: r.created_at,
    updated_at: r.updated_at,
    _turnstile_secret: r.turnstile_secret,
  };
}

/** Strips internal fields before returning to the dashboard. */
export function publicMapping(m: InternalMapping): Mapping {
  const { _turnstile_secret, ...rest } = m;
  void _turnstile_secret;
  return rest;
}

export async function getMappingById(env: Env, id: string): Promise<InternalMapping | null> {
  const r = await env.DB.prepare("SELECT * FROM mappings WHERE id = ?").bind(id).first<MappingRow>();
  return r ? rowToMapping(r) : null;
}

export async function getMappingBySlug(env: Env, slug: string): Promise<InternalMapping | null> {
  const r = await env.DB.prepare("SELECT * FROM mappings WHERE slug = ?").bind(slug).first<MappingRow>();
  return r ? rowToMapping(r) : null;
}

export async function listMappingsWithStats(env: Env, sinceMs: number): Promise<MappingWithStats[]> {
  const rows = (await env.DB.prepare("SELECT * FROM mappings ORDER BY created_at DESC").all<MappingRow>()).results;
  const stats = (
    await env.DB.prepare(
      "SELECT mapping_id, status, COUNT(*) AS n, MAX(created_at) AS last_at FROM messages WHERE created_at >= ? GROUP BY mapping_id, status",
    )
      .bind(sinceMs)
      .all<{ mapping_id: string; status: string; n: number; last_at: number }>()
  ).results;
  const lastAll = (
    await env.DB.prepare("SELECT mapping_id, MAX(created_at) AS last_at FROM messages GROUP BY mapping_id").all<{
      mapping_id: string;
      last_at: number;
    }>()
  ).results;
  return rows.map((r) => {
    const m = publicMapping(rowToMapping(r));
    const s = { sent: 0, failed: 0, filtered: 0, honeypot: 0, last_at: lastAll.find((x) => x.mapping_id === r.id)?.last_at ?? null };
    for (const x of stats) {
      if (x.mapping_id === r.id && x.status in s) (s as Record<string, number | null>)[x.status] = x.n;
    }
    return { ...m, stats: s };
  });
}

export function rowToKey(r: Record<string, unknown>): ApiKey {
  return {
    id: r.id as string,
    mapping_id: r.mapping_id as string,
    name: r.name as string,
    prefix: r.prefix as string,
    created_at: r.created_at as number,
    last_used_at: (r.last_used_at as number | null) ?? null,
    revoked_at: (r.revoked_at as number | null) ?? null,
  };
}

// ---- input validation ---------------------------------------------------------------------

export interface MappingInput {
  slug: string;
  name: string;
  description: string;
  mode: MappingMode;
  status: "active" | "paused";
  sender_email: string;
  sender_name: string;
  receiver_email: string;
  subject_template: string;
  reply_to_field: string;
  allowed_origins: string[];
  honeypot_field: string;
  turnstile_secret?: string; // undefined = keep existing
  filters: Filters;
  rate_limit_max: number;
  rate_limit_window: number;
  daily_limit: number;
  retention_days: number | null;
}

export class ValidationError extends Error {
  constructor(
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

function str(v: unknown, field: string, max: number, required = false): string {
  if (v === undefined || v === null) {
    if (required) throw new ValidationError(`${field} is required`, field);
    return "";
  }
  if (typeof v !== "string") throw new ValidationError(`${field} must be a string`, field);
  const t = v.trim();
  if (required && !t) throw new ValidationError(`${field} is required`, field);
  if (t.length > max) throw new ValidationError(`${field} is too long (max ${max})`, field);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F]/.test(t)) throw new ValidationError(`${field} contains control characters`, field);
  return t;
}

function int(v: unknown, field: string, min: number, max: number, def: number): number {
  if (v === undefined || v === null || v === "") return def;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) throw new ValidationError(`${field} must be a number`, field);
  if (n < min || n > max) throw new ValidationError(`${field} must be between ${min} and ${max}`, field);
  return Math.round(n);
}

export function parseMappingInput(body: unknown, existing?: InternalMapping): MappingInput {
  if (!body || typeof body !== "object") throw new ValidationError("Invalid body");
  const b = body as Record<string, unknown>;
  const pick = <T>(key: string, fallback: T): unknown => (b[key] !== undefined ? b[key] : fallback);

  const slug = str(pick("slug", existing?.slug), "slug", 48, true).toLowerCase();
  if (!SLUG_RE.test(slug)) throw new ValidationError("slug may only contain lowercase letters, numbers and dashes", "slug");
  const name = str(pick("name", existing?.name), "name", 80, true);
  const description = str(pick("description", existing?.description ?? ""), "description", 300);
  const mode = pick("mode", existing?.mode);
  if (mode !== "server" && mode !== "browser") throw new ValidationError("mode must be 'server' or 'browser'", "mode");
  const status = pick("status", existing?.status ?? "active");
  if (status !== "active" && status !== "paused") throw new ValidationError("status must be 'active' or 'paused'", "status");

  const sender_email = str(pick("sender_email", existing?.sender_email), "sender_email", 254, true).toLowerCase();
  const receiver_email = str(pick("receiver_email", existing?.receiver_email), "receiver_email", 254, true).toLowerCase();
  if (!isEmail(sender_email)) throw new ValidationError("sender_email is not a valid email address", "sender_email");
  if (!isEmail(receiver_email)) throw new ValidationError("receiver_email is not a valid email address", "receiver_email");
  const sender_name = str(pick("sender_name", existing?.sender_name ?? ""), "sender_name", 80);

  const subject_template = str(
    pick("subject_template", existing?.subject_template ?? "[{{mapping}}] New message from {{name}}"),
    "subject_template",
    200,
    true,
  );
  const reply_to_field = str(pick("reply_to_field", existing?.reply_to_field ?? "email"), "reply_to_field", 64);
  if (reply_to_field && !isValidFieldName(reply_to_field)) throw new ValidationError("reply_to_field is not a valid field name", "reply_to_field");
  const honeypot_field = str(pick("honeypot_field", existing?.honeypot_field ?? ""), "honeypot_field", 64);
  if (honeypot_field && !isValidFieldName(honeypot_field)) throw new ValidationError("honeypot_field is not a valid field name", "honeypot_field");

  const originsIn = pick("allowed_origins", existing?.allowed_origins ?? []);
  if (!Array.isArray(originsIn)) throw new ValidationError("allowed_origins must be a list", "allowed_origins");
  if (originsIn.length > 25) throw new ValidationError("At most 25 allowed origins", "allowed_origins");
  const allowed_origins: string[] = [];
  for (const o of originsIn) {
    const n = typeof o === "string" ? normalizeOrigin(o) : null;
    if (!n) throw new ValidationError(`"${String(o)}" is not a valid origin (use https://example.com or https://*.example.com)`, "allowed_origins");
    if (!allowed_origins.includes(n)) allowed_origins.push(n);
  }
  if (mode === "browser" && allowed_origins.length === 0) {
    throw new ValidationError("Browser mappings need at least one allowed origin", "allowed_origins");
  }

  let turnstile_secret: string | undefined;
  if (b.turnstile_secret !== undefined) {
    const t = str(b.turnstile_secret, "turnstile_secret", 200);
    // The masked value echoed back by the API means "unchanged".
    turnstile_secret = t.startsWith("••••") ? undefined : t;
  }

  const retention = pick("retention_days", existing?.retention_days ?? null);
  const retention_days = retention === null || retention === "" ? null : int(retention, "retention_days", 0, 3650, 0);

  return {
    slug,
    name,
    description,
    mode,
    status,
    sender_email,
    sender_name,
    receiver_email,
    subject_template,
    reply_to_field,
    allowed_origins,
    honeypot_field,
    turnstile_secret,
    filters: normalizeFilters(pick("filters", existing?.filters ?? DEFAULT_FILTERS)),
    rate_limit_max: int(pick("rate_limit_max", existing?.rate_limit_max), "rate_limit_max", 1, 100000, mode === "server" ? 60 : 5),
    rate_limit_window: int(pick("rate_limit_window", existing?.rate_limit_window), "rate_limit_window", 10, 86400, 60),
    daily_limit: int(pick("daily_limit", existing?.daily_limit), "daily_limit", 0, 1000000, 200),
    retention_days,
  };
}
