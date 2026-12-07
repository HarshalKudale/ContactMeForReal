import { Hono, type Context } from "hono";
import type { Env } from "../env";
import type { DestinationAddress, InstanceInfo, WorkersPlanSetting } from "../../shared/types";
import { VERSION } from "../env";
import { authState, requireOwner } from "../auth";
import { isEmail } from "../filters";
import { getDefaultRetention, setDefaultRetention, setWorkersPlanSetting } from "../settings";
import { forwardingPlan } from "../plan";
import { parseList } from "../protection";
import * as resend from "../resend-api";
import { resendStatus } from "../resend-api";
import * as cfApi from "../cf-api";
import { CfApiError } from "../cf-api";

export const admin = new Hono<{ Bindings: Env }>();

function err(c: { json: (b: unknown, s: number) => Response }, status: number, code: string, message: string, field?: string) {
  return c.json({ ok: false, error: { code, message, field } }, status);
}

// The whole of /api/admin is the owner's: it configures the instance. Signing in and out lives in /api/auth.
admin.use("*", requireOwner);

// ---- instance info -------------------------------------------------------------------------

admin.get("/instance", async (c) => {
  const env = c.env;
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
    resend: await resendStatus(env),
    forwarding: await forwardingPlan(env),
  };
  return c.json({ ok: true, instance: info, version: VERSION });
});

// ---- instance settings ---------------------------------------------------------------------

admin.put("/settings", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { default_retention_days?: unknown; workers_plan?: unknown } | null;
  if (body?.default_retention_days === undefined && body?.workers_plan === undefined) return err(c, 400, "nothing_to_save", "Nothing to save.");
  if (body.default_retention_days !== undefined) {
    const days = body.default_retention_days;
    if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 3650) {
      return err(c, 400, "invalid_retention", "Retention must be a whole number of days between 0 (keep forever) and 3650", "default_retention_days");
    }
    await setDefaultRetention(c.env, days);
  }
  if (body.workers_plan !== undefined) {
    const plan = body.workers_plan;
    if (plan !== "auto" && plan !== "free" && plan !== "paid") return err(c, 400, "invalid_plan", "The plan must be auto, free or paid.", "workers_plan");
    await setWorkersPlanSetting(c.env, plan as WorkersPlanSetting);
  }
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
    const used = (await c.env.DB.prepare("SELECT name, email_to FROM inboxes WHERE email_enabled = 1").all<{ name: string; email_to: string }>()).results;
    const addresses: DestinationAddress[] = list.map((a) => ({ ...a, used_by: used.filter((u) => parseList(u.email_to).includes(a.email)).map((u) => u.name) }));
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


// ---- Resend (optional email provider) -----------------------------------------------------

function resendFailure(c: Parameters<typeof err>[0], e: unknown) {
  if (e instanceof resend.ResendError) {
    if (e.status === 401 || e.status === 403 || e.resendName === "validation_error" && /api key/i.test(e.message)) return err(c, 400, "key_rejected", "Resend didn't accept this key. Copy it again in full, or create a new one.", "key");
    return err(c, 502, "resend_api", e.message);
  }
  return err(c, 500, "internal", e instanceof Error ? e.message : "Unexpected error");
}

/** Checks a key with Resend and, when asked, saves it (encrypted). The server re-validates on save. */
async function handleResendKey(c: Context<{ Bindings: Env }>, save: boolean) {
  if (save && (await resendStatus(c.env)).source === "env") {
    return err(c, 409, "key_from_secret", "A RESEND_API_KEY secret is set on this Worker and takes precedence. Remove it first to manage the key here.");
  }
  const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
  const key = typeof body?.key === "string" ? body.key.trim() : "";
  if (key.length < 20 || key.length > 200 || /\s/.test(key) || !key.startsWith("re_")) return err(c, 400, "invalid_key", "That doesn't look like a Resend API key (they start with re_). Copy it again.", "key");
  try {
    const found = await resend.inspectResendKey(c.env, key);
    if (save) await resend.saveResendKey(c.env, key);
    return c.json({ ok: true, ...found });
  } catch (e) {
    return resendFailure(c, e);
  }
}
admin.post("/resend/key/check", (c) => handleResendKey(c, false));
admin.put("/resend/key", (c) => handleResendKey(c, true));
admin.delete("/resend/key", async (c) => {
  if ((await resendStatus(c.env)).source === "env") return err(c, 409, "key_from_secret", "The key comes from a Worker secret; remove it with `wrangler secret delete RESEND_API_KEY`.");
  await resend.clearResendKey(c.env);
  return c.json({ ok: true });
});
admin.get("/resend/domains", async (c) => {
  try {
    return c.json({ ok: true, ...(await resend.listResendDomains(c.env)) });
  } catch (e) {
    return resendFailure(c, e);
  }
});
