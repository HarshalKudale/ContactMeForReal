import { Hono, type Context } from "hono";
import type { Env } from "../env";
import type { Analytics, AnalyticsPoint, DestinationAddress, InstanceInfo, MessageRecord } from "../../shared/types";
import { VERSION } from "../env";
import {
  announceSetupCode, authState, changePassword, checkPassword, checkSetupCode, claimPassword, clearSession, currentSession, issueSession, requireAdmin,
} from "../auth";
import { hashPassword, validateNewPassword } from "../password";
import { hashVisitor, randomToken, safeEqual, sha256Hex, uuid } from "../crypto";
import { hit } from "../ratelimit";
import {
  ValidationError,
  getMappingById,
  listMappingsWithStats,
  parseMappingInput,
  publicMapping,
  rowToKey,
} from "../mappings";
import { isEmail } from "../filters";
import { sendVerificationCode } from "../mail";
import { maybeRunMaintenance } from "../maintenance";
import { getDefaultRetention, setDefaultRetention } from "../settings";
import * as cfApi from "../cf-api";
import { CfApiError } from "../cf-api";
import { deliverSubmission } from "../pipeline";

export const admin = new Hono<{ Bindings: Env }>();

const DAY = 86400_000;

function err(c: { json: (b: unknown, s: number) => Response }, status: number, code: string, message: string, field?: string) {
  return c.json({ ok: false, error: { code, message, field } }, status);
}

// ---- session -------------------------------------------------------------------------------

admin.get("/session", async (c) => {
  const session = await currentSession(c);
  if (session.mode === "setup") c.executionCtx.waitUntil(announceSetupCode(c.env).catch((e) => console.error("setup code", e)));
  if (session.authenticated) c.executionCtx.waitUntil(maybeRunMaintenance(c.env).catch(() => {}));
  return c.json(session);
});

/** Throttle password guesses (login, setup code, current password on change): per visitor and instance-wide. */
async function tooManyAttempts(c: Context<{ Bindings: Env }>, bucket: string): Promise<Response | null> {
  const who = await hashVisitor(c.env, c.req.header("CF-Connecting-IP") ?? "unknown");
  const [perIp, global] = await Promise.all([hit(c.env, `${bucket}:${who}`, 900), hit(c.env, `${bucket}:all`, 900)]);
  if (perIp.count > 10 || global.count > 100) {
    return c.json({ ok: false, error: { code: "too_many_attempts", message: "Too many attempts. Try again in a few minutes." } }, 429, { "Retry-After": String(perIp.resetIn) });
  }
  return null;
}

admin.post("/login", async (c) => {
  const state = await authState(c.env);
  if (state.mode !== "password") return err(c, 400, "not_password_mode", "Password login is not enabled for this instance");
  const limited = await tooManyAttempts(c, "login");
  if (limited) return limited;
  const body = (await c.req.json().catch(() => null)) as { password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  if (!(await checkPassword(state, password))) return err(c, 401, "invalid_credentials", "Incorrect password");
  await issueSession(c, state.hash!);
  return c.json({ ok: true });
});

/**
 * First launch: whoever can read the Worker's logs has the one-time setup code, so only the owner can choose the
 * password. The claim is a single atomic insert, so two simultaneous setups can't both win.
 */
admin.post("/setup", async (c) => {
  const state = await authState(c.env);
  if (state.mode !== "setup") return err(c, 409, "already_set_up", "This dashboard already has a password.");
  const limited = await tooManyAttempts(c, "setup");
  if (limited) return limited;
  const body = (await c.req.json().catch(() => null)) as { code?: unknown; password?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!(await checkSetupCode(c.env, code))) return err(c, 403, "invalid_setup_code", "That setup code isn't right. Copy it again from your Worker's logs.", "code");
  const problem = validateNewPassword(password);
  if (problem) return err(c, 400, "weak_password", problem, "password");
  const hash = await hashPassword(password);
  if (!(await claimPassword(c.env, hash))) return err(c, 409, "already_set_up", "This dashboard already has a password.");
  await issueSession(c, hash);
  return c.json({ ok: true });
});

admin.post("/logout", async (c) => {
  clearSession(c);
  return c.json({ ok: true });
});

// Everything below requires an authenticated admin.
admin.use("*", async (c, next) => {
  const p = new URL(c.req.url).pathname;
  if (p.endsWith("/session") || p.endsWith("/login") || p.endsWith("/setup") || p.endsWith("/logout")) return next();
  return requireAdmin(c, next);
});

admin.post("/password", async (c) => {
  const state = await authState(c.env);
  if (state.mode !== "password") return err(c, 400, "not_password_mode", "This dashboard is protected by Cloudflare Access, not a password.");
  const limited = await tooManyAttempts(c, "login");
  if (limited) return limited;
  const body = (await c.req.json().catch(() => null)) as { current?: unknown; password?: unknown } | null;
  const current = typeof body?.current === "string" ? body.current : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!(await checkPassword(state, current))) return err(c, 401, "invalid_credentials", "Your current password isn't right.", "current");
  const problem = validateNewPassword(password);
  if (problem) return err(c, 400, "weak_password", problem, "password");
  if (password === current) return err(c, 400, "same_password", "Choose a different password.", "password");
  const hash = await hashPassword(password);
  await changePassword(c.env, hash);
  await issueSession(c, hash); // the old password's sessions stop working; keep this one signed in
  return c.json({ ok: true });
});

// ---- instance info -------------------------------------------------------------------------

admin.get("/instance", async (c) => {
  const env = c.env;
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM mappings").first<{ n: number }>();
  let account: { id: string; name: string | null } | null = null;
  const source = await cfApi.tokenSource(env);
  if (source || env.CF_ACCOUNT_ID) {
    try {
      account = await cfApi.resolveAccount(env);
    } catch {
      /* surfaced by /cloudflare/status */
    }
  }
  const info: InstanceInfo = {
    auth_mode: (await authState(env)).mode === "access" ? "access" : "password",
    base_url: new URL(c.req.url).origin,
    default_retention_days: await getDefaultRetention(env),
    cloudflare: { token_configured: source !== null, token_unreadable: await cfApi.tokenUnreadable(env), token_source: source, account_id: account?.id ?? null, account_name: account?.name ?? null },
    mappings: count?.n ?? 0,
  };
  return c.json({ ok: true, instance: info, version: VERSION });
});

// ---- instance settings ---------------------------------------------------------------------

admin.put("/settings", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { default_retention_days?: unknown } | null;
  const days = body?.default_retention_days;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 3650) {
    return err(c, 400, "invalid_retention", "Retention must be a whole number of days between 0 (keep forever) and 3650", "default_retention_days");
  }
  await setDefaultRetention(c.env, days);
  return c.json({ ok: true });
});

// ---- Cloudflare lookups --------------------------------------------------------------------

function cfError(c: Parameters<typeof err>[0], e: unknown) {
  if (e instanceof CfApiError) {
    if (e.status === 401 || e.status === 403) {
      return err(c, 502, "cloudflare_api", "Cloudflare refused the request. The token may have been deleted or is missing a permission. Reconnect to fix it.");
    }
    return err(c, 502, "cloudflare_api", e.message);
  }
  return err(c, 500, "internal", e instanceof Error ? e.message : "Unexpected error");
}

admin.get("/cloudflare/destinations", async (c) => {
  if (!(await cfApi.tokenConfigured(c.env))) return c.json({ ok: true, configured: false, addresses: [] });
  try {
    const list = await cfApi.listDestinations(c.env);
    const used = (await c.env.DB.prepare("SELECT receiver_email, name FROM mappings").all<{ receiver_email: string; name: string }>()).results;
    const addresses: DestinationAddress[] = list.map((a) => ({ ...a, used_by: used.filter((u) => u.receiver_email === a.email).map((u) => u.name) }));
    return c.json({ ok: true, configured: true, addresses });
  } catch (e) {
    return cfError(c, e);
  }
});

admin.post("/cloudflare/destinations", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isEmail(email)) return err(c, 400, "invalid_email", "Enter a valid email address", "email");
  try {
    const a = await cfApi.addDestination(c.env, email);
    return c.json({ ok: true, address: { ...a, used_by: [] } });
  } catch (e) {
    return cfError(c, e);
  }
});

admin.delete("/cloudflare/destinations/:id", async (c) => {
  try {
    await cfApi.deleteDestination(c.env, c.req.param("id"));
    return c.json({ ok: true });
  } catch (e) {
    return cfError(c, e);
  }
});

admin.get("/cloudflare/domains", async (c) => {
  if (!(await cfApi.tokenConfigured(c.env))) return c.json({ ok: true, configured: false, domains: [], zones: [] });
  try {
    const [domains, zones] = await Promise.all([cfApi.listSendingDomains(c.env), cfApi.listZoneNames(c.env)]);
    return c.json({ ok: true, configured: true, domains, zones });
  } catch (e) {
    return cfError(c, e);
  }
});

const DOMAIN = /^([a-z0-9-]+\.)+[a-z]{2,}$/;

/** Onboard a domain for Email Sending with the connected token, instead of sending the user to the Cloudflare dashboard. */
admin.post("/cloudflare/domains", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { domain?: unknown } | null;
  const domain = typeof body?.domain === "string" ? body.domain.trim().toLowerCase().replace(/^@/, "") : "";
  if (!DOMAIN.test(domain) || domain.length > 253) return err(c, 400, "invalid_domain", "Enter a domain like example.com.", "domain");
  if (!(await cfApi.tokenConfigured(c.env))) return err(c, 400, "not_connected", "Connect your Cloudflare account first.");
  try {
    const result = await cfApi.onboardSendingDomain(c.env, domain);
    return c.json({ ok: true, domain: result });
  } catch (e) {
    if (e instanceof cfApi.DomainNotInAccountError) {
      return err(c, 404, "domain_not_in_account", `${domain} isn't one of the domains this token can see. Add it to your Cloudflare account first, or pick another domain.`, "domain");
    }
    if (e instanceof CfApiError) {
      if (e.status === 401 || e.status === 403) {
        return err(c, 403, "token_cannot_onboard", "The connected token can't set up sending. Reconnect with the Email Sending permission, or do it in Cloudflare.");
      }
      console.error("onboarding a sending domain failed", e.status, e.code, e.message);
      return err(c, 502, "cloudflare_api", `Cloudflare didn't accept that: ${e.message}`);
    }
    throw e;
  }
});

// Connect / disconnect the Cloudflare account from the dashboard (instead of a deploy-time secret).
/**
 * Validates a candidate token against Cloudflare: is it accepted, can it see domains, can it manage inboxes.
 * `save` stores it (encrypted) only after every check passes. The server re-validates on save rather than trusting
 * that the client ran the check first.
 */
async function handleToken(c: Context<{ Bindings: Env }>, save: boolean) {
  if (save && (await cfApi.tokenSource(c.env)) === "env") {
    return err(c, 409, "token_from_secret", "A CF_API_TOKEN secret is set on this Worker and takes precedence. Remove it first to manage the token here.");
  }
  const body = (await c.req.json().catch(() => null)) as { token?: unknown; account_id?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  const accountId = typeof body?.account_id === "string" && /^[0-9a-f]{32}$/i.test(body.account_id) ? body.account_id : undefined;
  if (token.length < 20 || token.length > 200 || /\s/.test(token)) return err(c, 400, "invalid_token", "That doesn't look like a complete token. Copy it again.", "token");
  try {
    const found = await cfApi.inspectToken(c.env, token, accountId);
    if (save) {
      try {
        await cfApi.saveToken(c.env, token, found.account.id);
      } catch (e) {
        console.error("saving the token failed", e);
        return err(c, 500, "save_failed", "We couldn't store the token securely. Check that the database is reachable and try again.");
      }
    }
    return c.json({ ok: true, ...found });
  } catch (e) {
    if (e instanceof cfApi.TokenCheckError) {
      if (e.problem === "account") return c.json({ ok: false, error: { code: "choose_account", message: e.message, field: "account" }, accounts: e.accounts }, 400);
      const code = e.problem === "zone" ? "token_missing_zone" : e.problem === "routing" ? "token_missing_routing" : "token_rejected";
      return err(c, 400, code, e.message, e.problem);
    }
    if (e instanceof CfApiError && (e.status === 400 || e.status === 401 || e.status === 403)) {
      return err(c, 400, "token_rejected", "Cloudflare didn't accept this token. Copy it again in full.", "token");
    }
    return cfError(c, e);
  }
}

admin.post("/cloudflare/token/check", (c) => handleToken(c, false));
admin.put("/cloudflare/token", (c) => handleToken(c, true));

admin.delete("/cloudflare/token", async (c) => {
  if ((await cfApi.tokenSource(c.env)) === "env") return err(c, 409, "token_from_secret", "The token comes from a Worker secret; remove it with `wrangler secret delete CF_API_TOKEN`.");
  await cfApi.clearToken(c.env);
  return c.json({ ok: true });
});

admin.post("/cloudflare/refresh", async (c) => {
  cfApi.bustCaches();
  return c.json({ ok: true });
});

// ---- email tests (delivery-target confirmation) --------------------------------------------

admin.post("/tests", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { sender_email?: unknown; receiver_email?: unknown } | null;
  const sender = typeof body?.sender_email === "string" ? body.sender_email.trim().toLowerCase() : "";
  const receiver = typeof body?.receiver_email === "string" ? body.receiver_email.trim().toLowerCase() : "";
  if (!isEmail(sender)) return err(c, 400, "invalid_email", "Sender is not a valid email address", "sender_email");
  if (!isEmail(receiver)) return err(c, 400, "invalid_email", "Receiver is not a valid email address", "receiver_email");
  const sent = await hit(c.env, "tests", 3600);
  if (sent.count > 30) return err(c, 429, "too_many_tests", "Too many test emails this hour. Try again later.");

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  const id = uuid();
  try {
    await sendVerificationCode(c.env, { from: sender, to: receiver, code });
  } catch (e) {
    const x = e as { code?: string; message?: string };
    return c.json({ ok: false, error: { code: x.code ?? "send_failed", message: x.message ?? "Could not send the test email" } }, 502);
  }
  await c.env.DB.prepare(
    "INSERT INTO email_tests (id, sender_email, receiver_email, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(id, sender, receiver, await sha256Hex(`${id}:${code}`), Date.now() + 15 * 60_000, Date.now())
    .run();
  return c.json({ ok: true, test_id: id, expires_at: Date.now() + 15 * 60_000 });
});

admin.post("/tests/:id/confirm", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code.replace(/\s+/g, "") : "";
  const t = await c.env.DB.prepare("SELECT * FROM email_tests WHERE id = ?").bind(id).first<{
    code_hash: string;
    attempts: number;
    expires_at: number;
    confirmed_at: number | null;
  }>();
  if (!t) return err(c, 404, "not_found", "Unknown test");
  if (t.expires_at < Date.now()) return err(c, 410, "expired", "That code expired. Send a new test email.");
  if (t.attempts >= 5) return err(c, 429, "too_many_attempts", "Too many wrong codes. Send a new test email.");
  if (t.confirmed_at) return c.json({ ok: true });
  const ok = /^\d{6}$/.test(code) && (await safeEqual(await sha256Hex(`${id}:${code}`), t.code_hash));
  if (!ok) {
    await c.env.DB.prepare("UPDATE email_tests SET attempts = attempts + 1 WHERE id = ?").bind(id).run();
    return err(c, 400, "wrong_code", "That code doesn't match. Check the email and try again.");
  }
  await c.env.DB.prepare("UPDATE email_tests SET confirmed_at = ? WHERE id = ?").bind(Date.now(), id).run();
  return c.json({ ok: true });
});

/** A confirmed, unused test for exactly this sender+receiver pair. Marks it consumed. */
async function consumeTest(env: Env, testId: unknown, sender: string, receiver: string): Promise<boolean> {
  if (typeof testId !== "string") return false;
  const res = await env.DB.prepare(
    "UPDATE email_tests SET consumed_at = ? WHERE id = ? AND sender_email = ? AND receiver_email = ? AND confirmed_at IS NOT NULL AND consumed_at IS NULL AND confirmed_at > ?",
  )
    .bind(Date.now(), testId, sender, receiver, Date.now() - 60 * 60_000)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

// ---- mappings ------------------------------------------------------------------------------

admin.get("/mappings", async (c) => {
  const mappings = await listMappingsWithStats(c.env, Date.now() - 30 * DAY);
  return c.json({ ok: true, mappings });
});

admin.post("/mappings", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  let input;
  try {
    input = parseMappingInput(body);
  } catch (e) {
    if (e instanceof ValidationError) return err(c, 400, "validation", e.message, e.field);
    throw e;
  }
  if (!(await consumeTest(c.env, body?.test_id, input.sender_email, input.receiver_email))) {
    return err(c, 400, "unconfirmed", "Send a test email to the receiver and enter the confirmation code before saving.");
  }
  const id = uuid();
  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO mappings (id, slug, name, description, status, mode, sender_email, sender_name, sender_domain, receiver_email, subject_template,
       reply_to_field, allowed_origins, honeypot_field, turnstile_secret, filters, rate_limit_max, rate_limit_window, daily_limit, retention_days,
       verified_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id, input.slug, input.name, input.description, input.status, input.mode, input.sender_email, input.sender_name,
      input.sender_email.split("@")[1], input.receiver_email, input.subject_template, input.reply_to_field,
      JSON.stringify(input.allowed_origins), input.honeypot_field, input.turnstile_secret ?? "", JSON.stringify(input.filters),
      input.rate_limit_max, input.rate_limit_window, input.daily_limit, input.retention_days, now, now, now,
    )
    .run();
  let api_key: string | null = null;
  if (input.mode === "server") api_key = await createKey(c.env, id, "Default key");
  const mapping = (await getMappingById(c.env, id))!;
  return c.json({ ok: true, mapping: publicMapping(mapping), api_key }, 201);
});

admin.get("/mappings/:id", async (c) => {
  const m = await getMappingById(c.env, c.req.param("id"));
  if (!m) return err(c, 404, "not_found", "Mapping not found");
  const keys = (await c.env.DB.prepare("SELECT * FROM api_keys WHERE mapping_id = ? ORDER BY created_at DESC").bind(m.id).all()).results.map(rowToKey);
  return c.json({ ok: true, mapping: publicMapping(m), keys });
});

admin.patch("/mappings/:id", async (c) => {
  const existing = await getMappingById(c.env, c.req.param("id"));
  if (!existing) return err(c, 404, "not_found", "Mapping not found");
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  let input;
  try {
    input = parseMappingInput(body, existing);
  } catch (e) {
    if (e instanceof ValidationError) return err(c, 400, "validation", e.message, e.field);
    throw e;
  }
  const targetChanged = input.sender_email !== existing.sender_email || input.receiver_email !== existing.receiver_email;
  if (targetChanged && !(await consumeTest(c.env, body?.test_id, input.sender_email, input.receiver_email))) {
    return err(c, 400, "unconfirmed", "Changing the sender or receiver requires a confirmed test email for the new addresses.");
  }
  const now = Date.now();
  await c.env.DB.prepare(
    `UPDATE mappings SET slug=?, name=?, description=?, status=?, mode=?, sender_email=?, sender_name=?, sender_domain=?, receiver_email=?,
       subject_template=?, reply_to_field=?, allowed_origins=?, honeypot_field=?, turnstile_secret=?, filters=?, rate_limit_max=?,
       rate_limit_window=?, daily_limit=?, retention_days=?, verified_at=?, updated_at=? WHERE id=?`,
  )
    .bind(
      input.slug, input.name, input.description, input.status, input.mode, input.sender_email, input.sender_name,
      input.sender_email.split("@")[1], input.receiver_email, input.subject_template, input.reply_to_field,
      JSON.stringify(input.allowed_origins), input.honeypot_field, input.turnstile_secret ?? existing._turnstile_secret,
      JSON.stringify(input.filters), input.rate_limit_max, input.rate_limit_window, input.daily_limit, input.retention_days,
      targetChanged ? now : existing.verified_at, now, existing.id,
    )
    .run();
  return c.json({ ok: true, mapping: publicMapping((await getMappingById(c.env, existing.id))!) });
});

admin.delete("/mappings/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM messages WHERE mapping_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM api_keys WHERE mapping_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM mappings WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

/** Runs a sample submission through the full pipeline (delivery + record, flagged as test). */
admin.post("/mappings/:id/send-test", async (c) => {
  const m = await getMappingById(c.env, c.req.param("id"));
  if (!m) return err(c, 404, "not_found", "Mapping not found");
  const fields: [string, string][] = [
    ["name", "Test Visitor"],
    [m.reply_to_field || "email", "visitor@example.com"],
    ["message", "This is a test submission sent from the dashboard. If you can read this, the mapping works end to end."],
  ];
  const out = await deliverSubmission(c.env, m, fields, {
    visitorHash: null, country: null, origin: new URL(c.req.url).origin, userAgent: "ContactMeForReal dashboard", authVia: "dashboard", isTest: true, startedAt: Date.now(),
  });
  return c.json({ ok: out.status === "sent", record_id: out.recordId, status: out.status, error: out.error }, out.status === "sent" ? 200 : 502);
});

// ---- API keys ------------------------------------------------------------------------------

async function createKey(env: Env, mappingId: string, name: string): Promise<string> {
  const key = `cmfr_${randomToken(32)}`;
  await env.DB.prepare("INSERT INTO api_keys (id, mapping_id, name, prefix, key_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(uuid(), mappingId, name.slice(0, 60), key.slice(0, 11), await sha256Hex(key), Date.now())
    .run();
  return key;
}

admin.post("/mappings/:id/keys", async (c) => {
  const m = await getMappingById(c.env, c.req.param("id"));
  if (!m) return err(c, 404, "not_found", "Mapping not found");
  const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" && body.name.trim() ? body.name.trim() : "API key";
  const count = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM api_keys WHERE mapping_id = ? AND revoked_at IS NULL").bind(m.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= 10) return err(c, 400, "too_many_keys", "Revoke an unused key first (max 10 active keys per mapping).");
  const key = await createKey(c.env, m.id, name);
  return c.json({ ok: true, api_key: key }, 201);
});

admin.delete("/mappings/:id/keys/:keyId", async (c) => {
  await c.env.DB.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND mapping_id = ? AND revoked_at IS NULL")
    .bind(Date.now(), c.req.param("keyId"), c.req.param("id"))
    .run();
  return c.json({ ok: true });
});

// ---- messages ------------------------------------------------------------------------------

interface MessageRow {
  id: string; mapping_id: string; status: MessageRecord["status"]; is_test: number; error_code: string | null; error_message: string | null;
  sender_email: string; receiver_email: string; subject: string; reply_to: string | null; payload: string; email_id: string | null;
  visitor_hash: string | null; country: string | null; origin: string | null; user_agent: string | null; auth_via: string | null;
  duration_ms: number | null; created_at: number; mapping_name?: string; mapping_slug?: string;
}

function rowToMessage(r: MessageRow, withPayload = true): MessageRecord {
  let payload: [string, string][] = [];
  if (withPayload) {
    try {
      payload = JSON.parse(r.payload);
    } catch {
      /* keep empty */
    }
  }
  return { ...r, is_test: !!r.is_test, payload };
}

admin.get("/messages", async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.mapping) { where.push("m.mapping_id = ?"); args.push(q.mapping); }
  if (q.status && ["sent", "failed", "filtered", "honeypot"].includes(q.status)) { where.push("m.status = ?"); args.push(q.status); }
  if (q.search) {
    where.push("(m.payload LIKE ? ESCAPE '\\' OR m.subject LIKE ? ESCAPE '\\')");
    const like = `%${q.search.replace(/[\\%_]/g, (x) => "\\" + x)}%`;
    args.push(like, like);
  }
  if (q.before) { where.push("m.created_at < ?"); args.push(Number(q.before)); }
  const limit = Math.min(100, Math.max(1, Number(q.limit ?? 25) || 25));
  const sql = `SELECT m.*, mp.name AS mapping_name, mp.slug AS mapping_slug FROM messages m JOIN mappings mp ON mp.id = m.mapping_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY m.created_at DESC LIMIT ?`;
  const rows = (await c.env.DB.prepare(sql).bind(...args, limit + 1).all<MessageRow>()).results;
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).map((r) => rowToMessage(r));
  return c.json({ ok: true, messages: page, next_before: hasMore ? page[page.length - 1].created_at : null });
});

admin.get("/messages/:id", async (c) => {
  const r = await c.env.DB.prepare(
    "SELECT m.*, mp.name AS mapping_name, mp.slug AS mapping_slug FROM messages m JOIN mappings mp ON mp.id = m.mapping_id WHERE m.id = ?",
  ).bind(c.req.param("id")).first<MessageRow>();
  if (!r) return err(c, 404, "not_found", "Message not found");
  return c.json({ ok: true, message: rowToMessage(r) });
});

admin.delete("/messages/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM messages WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

/** Re-delivers a stored submission (typically after fixing a failed delivery). */
admin.post("/messages/:id/resend", async (c) => {
  const r = await c.env.DB.prepare("SELECT * FROM messages WHERE id = ?").bind(c.req.param("id")).first<MessageRow>();
  if (!r) return err(c, 404, "not_found", "Message not found");
  if (r.status === "honeypot") return err(c, 400, "not_resendable", "Honeypot submissions are not resent");
  const m = await getMappingById(c.env, r.mapping_id);
  if (!m) return err(c, 404, "not_found", "Mapping not found");
  const fields = (JSON.parse(r.payload) as [string, string][]).filter(([k]) => k);
  const out = await deliverSubmission(c.env, m, fields, {
    visitorHash: r.visitor_hash, country: r.country, origin: r.origin, userAgent: r.user_agent, authVia: "dashboard", isTest: !!r.is_test, startedAt: Date.now(),
  });
  return c.json({ ok: out.status === "sent", record_id: out.recordId, status: out.status, error: out.error }, out.status === "sent" ? 200 : 502);
});

// ---- analytics -----------------------------------------------------------------------------

admin.get("/analytics", async (c) => {
  const range = c.req.query("range") ?? "7d";
  const mappingId = c.req.query("mapping") || null;
  const spans: Record<string, number> = { "24h": 1, "7d": 7, "30d": 30, "90d": 90 };
  const days = spans[range] ?? 7;
  const granularity: "hour" | "day" = days === 1 ? "hour" : "day";
  const since = Date.now() - days * DAY;
  const mw = mappingId ? " AND mapping_id = ?" : "";
  const mArgs = mappingId ? [mappingId] : [];

  const fmt = granularity === "hour" ? "%Y-%m-%dT%H:00" : "%Y-%m-%d";
  const [seriesRows, byMapping, totals, origins, countries, errors] = await Promise.all([
    c.env.DB.prepare(`SELECT strftime('${fmt}', created_at/1000, 'unixepoch') AS bucket, status, COUNT(*) AS n FROM messages WHERE created_at >= ?${mw} GROUP BY bucket, status`)
      .bind(since, ...mArgs).all<{ bucket: string; status: string; n: number }>(),
    c.env.DB.prepare(
      `SELECT mp.id AS mapping_id, mp.name, mp.slug,
         SUM(m.status='sent') AS sent, SUM(m.status='failed') AS failed, SUM(m.status='filtered') AS filtered, SUM(m.status='honeypot') AS honeypot
       FROM mappings mp LEFT JOIN messages m ON m.mapping_id = mp.id AND m.created_at >= ?
       ${mappingId ? "WHERE mp.id = ?" : ""} GROUP BY mp.id ORDER BY (COUNT(m.id)) DESC LIMIT 50`,
    ).bind(since, ...mArgs).all<Analytics["by_mapping"][number]>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total, SUM(status='sent') AS sent, SUM(status='failed') AS failed, SUM(status='filtered') AS filtered,
         SUM(status='honeypot') AS honeypot, AVG(CASE WHEN status IN ('sent','failed') THEN duration_ms END) AS avg_duration_ms
       FROM messages WHERE created_at >= ?${mw}`,
    ).bind(since, ...mArgs).first<Analytics["totals"]>(),
    c.env.DB.prepare(`SELECT origin, COUNT(*) AS count FROM messages WHERE created_at >= ? AND origin IS NOT NULL${mw} GROUP BY origin ORDER BY count DESC LIMIT 8`)
      .bind(since, ...mArgs).all<{ origin: string; count: number }>(),
    c.env.DB.prepare(`SELECT country, COUNT(*) AS count FROM messages WHERE created_at >= ? AND country IS NOT NULL${mw} GROUP BY country ORDER BY count DESC LIMIT 8`)
      .bind(since, ...mArgs).all<{ country: string; count: number }>(),
    c.env.DB.prepare(`SELECT error_code AS code, COUNT(*) AS count FROM messages WHERE created_at >= ? AND error_code IS NOT NULL${mw} GROUP BY error_code ORDER BY count DESC LIMIT 8`)
      .bind(since, ...mArgs).all<{ code: string; count: number }>(),
  ]);

  // Fill gaps so charts have a continuous axis.
  const map = new Map<string, AnalyticsPoint>();
  const step = granularity === "hour" ? 3600_000 : DAY;
  const buckets = granularity === "hour" ? 24 : days;
  const end = new Date();
  for (let i = buckets; i >= 0; i--) {
    const d = new Date(end.getTime() - i * step);
    const key = granularity === "hour" ? d.toISOString().slice(0, 13) + ":00" : d.toISOString().slice(0, 10);
    map.set(key, { bucket: key, sent: 0, failed: 0, filtered: 0, honeypot: 0 });
  }
  for (const r of seriesRows.results) {
    const p = map.get(r.bucket) ?? { bucket: r.bucket, sent: 0, failed: 0, filtered: 0, honeypot: 0 };
    (p as unknown as Record<string, number>)[r.status] = r.n;
    map.set(r.bucket, p);
  }
  const t = totals ?? { total: 0, sent: 0, failed: 0, filtered: 0, honeypot: 0, avg_duration_ms: null };
  const out: Analytics = {
    range,
    granularity,
    totals: { total: t.total ?? 0, sent: t.sent ?? 0, failed: t.failed ?? 0, filtered: t.filtered ?? 0, honeypot: t.honeypot ?? 0, avg_duration_ms: t.avg_duration_ms ? Math.round(t.avg_duration_ms) : null },
    series: [...map.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)),
    by_mapping: byMapping.results.map((r) => ({ ...r, sent: r.sent ?? 0, failed: r.failed ?? 0, filtered: r.filtered ?? 0, honeypot: r.honeypot ?? 0 })),
    top_origins: origins.results,
    top_countries: countries.results,
    errors: errors.results,
  };
  return c.json({ ok: true, analytics: out });
});

