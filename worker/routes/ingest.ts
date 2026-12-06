import { Hono } from "hono";
import type { Context } from "hono";
import type { Env } from "../env";
import { hashVisitor, randomToken, sha256Hex } from "../crypto";
import { getMappingBySlug } from "../mappings";
import { originAllowed, requestOrigin } from "../origins";
import { PayloadError, parsePayload, type Fields } from "../payload";
import { applyFilters } from "../filters";
import { hit } from "../ratelimit";
import { deliverSubmission, recordMessage, type SubmissionMeta } from "../pipeline";
import { ERROR_HINTS } from "../mail";
import { maybeRunMaintenance } from "../maintenance";

export const ingest = new Hono<{ Bindings: Env }>();

type Ctx = Context<{ Bindings: Env }>;

function wantsJson(c: Ctx): boolean {
  const ct = (c.req.header("content-type") ?? "").toLowerCase();
  const accept = (c.req.header("accept") ?? "").toLowerCase();
  return ct.includes("application/json") || accept.includes("application/json") || !accept.includes("text/html");
}

function page(title: string, message: string, ok: boolean): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f6f6;color:#111}
main{background:#fff;border:1px solid #e5e5e5;border-radius:12px;padding:32px 36px;max-width:420px;text-align:center}
h1{font-size:20px;margin:0 0 8px;color:${ok ? "#15803d" : "#b91c1c"}}p{margin:0;color:#555}
@media(prefers-color-scheme:dark){body{background:#111;color:#eee}main{background:#1b1b1b;border-color:#333}p{color:#aaa}}</style>
<main><h1>${esc(title)}</h1><p>${esc(message)}</p></main>`;
}

function corsHeaders(origin: string | null): Record<string, string> {
  return origin
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Accept",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
}

interface Reply {
  status: number;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  headers?: Record<string, string>;
  redirect?: string | null;
}

function reply(c: Ctx, r: Reply): Response {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(r.headers ?? {}) };
  const ok = r.status < 400;
  if (ok && r.redirect) return new Response(null, { status: 303, headers: { ...headers, Location: r.redirect } });
  if (wantsJson(c)) {
    const body = ok ? { ok: true, ...(r.data ?? {}) } : { ok: false, error: { code: r.code ?? "error", message: r.message ?? "Request failed" } };
    return new Response(JSON.stringify(body), { status: r.status, headers: { ...headers, "Content-Type": "application/json" } });
  }
  return new Response(page(ok ? "Thanks!" : "Something went wrong", ok ? "Your message has been sent." : (r.message ?? "Request failed"), ok), {
    status: r.status,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
}

async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}), idempotency_key: randomToken(12) }),
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

function extractKey(c: Ctx): string | null {
  const auth = c.req.header("Authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  return m?.[1] ?? c.req.header("X-API-Key") ?? null;
}

ingest.options("/send/:slug", async (c) => {
  const mapping = await getMappingBySlug(c.env, c.req.param("slug"));
  const origin = c.req.header("Origin");
  if (!mapping || mapping.mode !== "browser" || !origin || !originAllowed(origin, mapping.allowed_origins)) {
    return new Response(null, { status: 403, headers: { Vary: "Origin" } });
  }
  return new Response(null, { status: 204, headers: corsHeaders(new URL(origin).origin) });
});

ingest.post("/send/:slug", async (c) => {
  const startedAt = Date.now();
  const env = c.env;
  c.executionCtx.waitUntil(maybeRunMaintenance(env).catch((e) => console.error("maintenance failed", e)));
  const mapping = await getMappingBySlug(env, c.req.param("slug"));
  if (!mapping) return reply(c, { status: 404, code: "not_found", message: "Form not found." });

  const ip = c.req.header("CF-Connecting-IP") ?? "";
  const country = c.req.header("CF-IPCountry") ?? null;

  // 1) Coarse per-IP flood guard (no D1 involved).
  if (env.INGEST_LIMITER) {
    try {
      const { success } = await env.INGEST_LIMITER.limit({ key: ip || "unknown" });
      if (!success) return reply(c, { status: 429, code: "rate_limited", message: "Too many requests", headers: { "Retry-After": "60" } });
    } catch {
      /* limiter unavailable: continue, D1 counters still apply */
    }
  }

  // 2) Authenticate the caller according to the mapping's mode.
  let authVia: SubmissionMeta["authVia"];
  let identity: string; // what the per-mapping rate limit is keyed on
  let origin: string | null = null;
  let cors: Record<string, string> = {};

  if (mapping.mode === "server") {
    const key = extractKey(c);
    if (!key) return reply(c, { status: 401, code: "missing_api_key", message: "Send your API key as 'Authorization: Bearer <key>'" });
    const hash = await sha256Hex(key);
    const row = await env.DB.prepare("SELECT id, mapping_id, revoked_at FROM api_keys WHERE key_hash = ?")
      .bind(hash)
      .first<{ id: string; mapping_id: string; revoked_at: number | null }>();
    if (!row || row.mapping_id !== mapping.id || row.revoked_at) {
      return reply(c, { status: 401, code: "invalid_api_key", message: "Invalid or revoked API key" });
    }
    c.executionCtx.waitUntil(env.DB.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").bind(Date.now(), row.id).run());
    authVia = "api_key";
    identity = `key:${row.id}`;
    origin = c.req.header("Origin") ?? null;
  } else {
    origin = requestOrigin(c.req.raw);
    if (!origin || !originAllowed(origin, mapping.allowed_origins)) {
      return reply(c, { status: 403, code: "origin_not_allowed", message: "This website isn't allowed to send messages through this form." });
    }
    cors = corsHeaders(new URL(origin).origin);
    authVia = "origin";
    identity = `ip:${await hashVisitor(env, ip || "unknown")}`;
  }
  const withCors = (r: Reply): Response => reply(c, { ...r, headers: { ...cors, ...(r.headers ?? {}) } });

  if (mapping.status === "paused") return withCors({ status: 403, code: "mapping_paused", message: "This form is paused." });

  // 3) Per-mapping rate limit.
  const rl = await hit(env, `rl:${mapping.id}:${identity}`, mapping.rate_limit_window);
  if (rl.count > mapping.rate_limit_max) {
    return withCors({ status: 429, code: "rate_limited", message: "Too many submissions, try again later", headers: { "Retry-After": String(rl.resetIn) } });
  }

  const visitorHash = ip ? await hashVisitor(env, ip) : null;
  const meta: SubmissionMeta = {
    visitorHash,
    country,
    origin: origin ?? null,
    userAgent: c.req.header("User-Agent") ?? null,
    authVia,
    startedAt,
  };

  // 4) Parse + sanitise.
  let fields: Fields;
  try {
    fields = (await parsePayload(c.req.raw)).fields;
  } catch (e) {
    if (e instanceof PayloadError) return withCors({ status: e.status, code: e.code, message: e.message });
    throw e;
  }

  // Control fields never reach the email.
  const take = (name: string): string => {
    const i = fields.findIndex(([k]) => k.toLowerCase() === name.toLowerCase());
    if (i < 0) return "";
    const v = fields[i][1];
    fields = fields.filter((_, j) => j !== i);
    return v;
  };
  const turnstileToken = take("cf-turnstile-response");
  const redirectRaw = take("_redirect");
  const honeypotValue = mapping.honeypot_field ? take(mapping.honeypot_field) : "";

  let redirect: string | null = null;
  if (redirectRaw && mapping.mode === "browser") {
    try {
      const u = new URL(redirectRaw);
      if (originAllowed(u.origin, mapping.allowed_origins)) redirect = u.toString();
    } catch {
      /* ignore bad redirect */
    }
  }
  const success = (data: Record<string, unknown>) => withCors({ status: 200, data, redirect });

  // 5) Honeypot: look successful to the bot, record it, send nothing.
  if (honeypotValue) {
    await recordMessage(env, { mapping, status: "honeypot", fields: [...fields, [mapping.honeypot_field, honeypotValue.slice(0, 200)]], meta, error: { code: "honeypot", message: "Honeypot field was filled" } });
    return success({ id: crypto.randomUUID() });
  }

  // 6) Turnstile (browser mappings with a secret configured).
  if (mapping.mode === "browser" && mapping._turnstile_secret) {
    if (!(await verifyTurnstile(mapping._turnstile_secret, turnstileToken, ip))) {
      return withCors({ status: 403, code: "captcha_failed", message: "Human verification failed" });
    }
  }

  // 7) Filters.
  const filtered = applyFilters(fields, mapping.filters, { ip, replyToField: mapping.reply_to_field });
  if (!filtered.ok) {
    await recordMessage(env, { mapping, status: "filtered", fields, meta, error: { code: filtered.code, message: filtered.message } });
    return withCors({ status: 422, code: filtered.code, message: filtered.message });
  }

  // 8) Daily cap protects the receiver's inbox from floods that slip past the other checks.
  if (mapping.daily_limit > 0) {
    const day = await hit(env, `day:${mapping.id}`, 86400);
    if (day.count > mapping.daily_limit) {
      return withCors({ status: 429, code: "daily_limit", message: "Daily submission limit reached", headers: { "Retry-After": String(day.resetIn) } });
    }
  }

  // 9) Deliver + record.
  const out = await deliverSubmission(env, mapping, filtered.fields, meta);
  if (out.status === "failed") {
    const hint = out.error ? ERROR_HINTS[out.error.code] : undefined;
    console.error("delivery failed", mapping.slug, out.error?.code, hint ?? "");
    return withCors({ status: 502, code: "delivery_failed", message: "The message could not be delivered. The site owner has been notified in their dashboard." });
  }
  return success({ id: out.recordId });
});

ingest.all("/send/:slug", (c) => reply(c, { status: 405, code: "method_not_allowed", message: "Use POST", headers: { Allow: "POST, OPTIONS" } }));

