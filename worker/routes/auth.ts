import { Hono, type Context } from "hono";
import type { Env } from "../env";
import { authState, clearSession, currentSession, isCloud, isCrossOriginWrite, issueSession, requireOwner, requireUser } from "../auth";
import { hashVisitor, randomToken, sha256Hex } from "../crypto";
import { maybeRunMaintenance } from "../maintenance";
import { NO_ACCOUNT_HASH, hashPassword, validateNewPassword, verifyPassword } from "../password";
import { hit } from "../ratelimit";
import { seal, unseal } from "../secret-box";
import {
  OWNER_ID, acceptInvite, claimOwner, createInvite, getUser, getUserByEmail, listInvites, normalizeEmail, revokeInvite, setPassword,
} from "../users";

/**
 * Accounts and sessions.
 *
 *   GET    /api/auth/session                 who is signed in, and what this instance is
 *   POST   /api/auth/setup                   create the owner account (once)
 *   POST   /api/auth/login | /logout
 *   POST   /api/auth/register                accept an invite (cloud mode only)
 *   POST   /api/auth/password                change your own password
 *   GET/POST/DELETE /api/auth/invites        the owner's invites (cloud mode only)
 *   GET/POST/DELETE /api/auth/master-key     your key for every inbox of yours over MCP
 */
export const authRoutes = new Hono<{ Bindings: Env }>();

type Ctx = Context<{ Bindings: Env }>;

const err = (c: Ctx, status: 400 | 401 | 403 | 404 | 409, code: string, message: string, field?: string) =>
  c.json({ ok: false, error: { code, message, field } }, status);

// Signing in sets a cookie, so another site must not be able to do it for a visitor either.
authRoutes.use("*", async (c, next) => {
  if (isCrossOriginWrite(c)) return err(c, 403, "bad_origin", "Cross-origin request blocked");
  await next();
});

/**
 * Throttles password and invite guessing: per visitor, plus per target. A self-hosted instance has one target ("all"); in
 * cloud mode it is the email, so one person's attacker can't lock everyone else out.
 */
async function tooManyAttempts(c: Ctx, bucket: string, target: string): Promise<Response | null> {
  const who = await hashVisitor(c.env, c.req.header("CF-Connecting-IP") ?? "unknown");
  const second = isCloud(c.env) ? { key: await sha256Hex(target), max: 30 } : { key: "all", max: 100 };
  const [perIp, perTarget] = await Promise.all([hit(c.env, `${bucket}:${who}`, 900), hit(c.env, `${bucket}:${second.key}`, 900)]);
  if (perIp.count > 10 || perTarget.count > second.max) {
    return c.json({ ok: false, error: { code: "too_many_attempts", message: "Too many attempts. Try again in a few minutes." } }, 429, { "Retry-After": String(perIp.resetIn) });
  }
  return null;
}

async function credentials(c: Ctx) {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const text = (key: string) => (typeof body?.[key] === "string" ? (body[key] as string) : "");
  return { email: normalizeEmail(body?.email), password: text("password"), current: text("current"), invite: text("invite") };
}

authRoutes.get("/session", async (c) => {
  const session = await currentSession(c);
  if (session.authenticated) c.executionCtx.waitUntil(maybeRunMaintenance(c.env).catch(() => {}));
  return c.json(session);
});

/**
 * First launch: the first account created is the owner. An unclaimed instance holds nothing and can act on nothing, so
 * there is nothing to protect yet. `ADMIN_EMAIL` narrows who may claim it.
 */
authRoutes.post("/setup", async (c) => {
  if ((await authState(c.env)).mode !== "setup") return err(c, 409, "already_set_up", "This instance already has an owner. Sign in instead.");
  const { email, password } = await credentials(c);
  if (!email) return err(c, 400, "validation", "Enter a valid email address.", "email");
  // Compared as written, so a typo in ADMIN_EMAIL locks the claim rather than opening it to anyone.
  const reserved = c.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (reserved && email !== reserved) return err(c, 403, "email_not_allowed", "This instance is reserved for another email address.", "email");
  const problem = validateNewPassword(password);
  if (problem) return err(c, 400, "weak_password", problem, "password");
  const other = await getUserByEmail(c.env, email);
  if (other && other.id !== OWNER_ID) return err(c, 409, "email_taken", "That email already has an account here.", "email");
  const hash = await hashPassword(password);
  if (!(await claimOwner(c.env, email, hash))) return err(c, 409, "already_set_up", "This instance already has an owner. Sign in instead.");
  await issueSession(c, { id: OWNER_ID, email, password_hash: hash });
  return c.json({ ok: true });
});

authRoutes.post("/login", async (c) => {
  if ((await authState(c.env)).mode !== "password") return err(c, 400, "not_password_mode", "Password sign-in is not enabled for this instance");
  const { email, password } = await credentials(c);
  const limited = await tooManyAttempts(c, "login", email ?? "");
  if (limited) return limited;
  const user = email ? await getUserByEmail(c.env, email) : null;
  // Without an account there is still a hash to check, so the answer takes as long as for a wrong password.
  const ok = await verifyPassword(password, user?.password_hash ?? NO_ACCOUNT_HASH);
  if (!user?.password_hash || !ok) return err(c, 401, "invalid_credentials", "Incorrect email or password");
  await issueSession(c, user);
  return c.json({ ok: true });
});

authRoutes.post("/logout", (c) => {
  clearSession(c);
  return c.json({ ok: true });
});

authRoutes.post("/register", async (c) => {
  if (!isCloud(c.env)) return err(c, 403, "registration_closed", "Registration is closed on a self-hosted instance.");
  const { email, password, invite } = await credentials(c);
  const limited = await tooManyAttempts(c, "register", email ?? "");
  if (limited) return limited;
  const refused = () => err(c, 403, "invalid_invite", "This invite is not valid. It may have expired, been used, or be for a different email.");
  if (!invite) return refused();
  if (!email) return err(c, 400, "validation", "Enter a valid email address.", "email");
  const problem = validateNewPassword(password);
  if (problem) return err(c, 400, "weak_password", problem, "password");
  const user = await acceptInvite(c.env, invite, email, await hashPassword(password));
  if (!user) return refused();
  await issueSession(c, user);
  return c.json({ ok: true }, 201);
});

authRoutes.post("/password", requireUser, async (c) => {
  if ((await authState(c.env)).mode !== "password") return err(c, 400, "not_password_mode", "This dashboard is protected by Cloudflare Access, not a password.");
  const user = (await getUser(c.env, c.get("user").id))!;
  const limited = await tooManyAttempts(c, "login", user.email);
  if (limited) return limited;
  const { current, password } = await credentials(c);
  if (!(await verifyPassword(current, user.password_hash!))) return err(c, 401, "invalid_credentials", "Your current password isn't right.", "current");
  const problem = validateNewPassword(password);
  if (problem) return err(c, 400, "weak_password", problem, "password");
  if (password === current) return err(c, 400, "same_password", "Choose a different password.", "password");
  const hash = await hashPassword(password);
  await setPassword(c.env, user.id, hash);
  await issueSession(c, { ...user, password_hash: hash }); // the old password's sessions stop working; keep this one signed in
  return c.json({ ok: true });
});

// ---- invites -------------------------------------------------------------------------------

authRoutes.use("/invites/*", requireOwner, async (c, next) => {
  if (!isCloud(c.env)) return err(c, 403, "registration_closed", "A self-hosted instance has one account. Set APP_MODE=cloud to invite others.");
  await next();
});

authRoutes.get("/invites", async (c) => c.json({ ok: true, invites: await listInvites(c.env) }));

authRoutes.post("/invites", async (c) => {
  const { email } = await credentials(c);
  if (!email) return err(c, 400, "validation", "Enter a valid email address.", "email");
  if (await getUserByEmail(c.env, email)) return err(c, 409, "email_taken", "That email already has an account.", "email");
  const { invite, token } = await createInvite(c.env, email);
  // The token rides in the fragment, which browsers never send to a server, so it stays out of request logs.
  return c.json({ ok: true, invite, url: `${new URL(c.req.url).origin}/signup#${token}` }, 201);
});

authRoutes.delete("/invites/:id", async (c) => {
  await revokeInvite(c.env, c.req.param("id"));
  return c.json({ ok: true });
});

// ---- MCP master key ------------------------------------------------------------------------

/** Opens every one of the user's own inboxes over MCP. One at a time. */
authRoutes.get("/master-key", requireUser, async (c) => {
  const id = c.get("user").id;
  const row = await c.env.DB.prepare("SELECT master_key_hash, master_key_sealed FROM users WHERE id = ?")
    .bind(id)
    .first<{ master_key_hash: string | null; master_key_sealed: string | null }>();
  const key = row?.master_key_sealed ? await unseal(c.env, row.master_key_sealed, `key:${id}:master`) : null;
  return c.json({ ok: true, set: !!row?.master_key_hash, key });
});

authRoutes.post("/master-key", requireUser, async (c) => {
  const id = c.get("user").id;
  const key = `cmfr_${randomToken(32)}`;
  await c.env.DB.prepare("UPDATE users SET master_key_hash = ?, master_key_sealed = ? WHERE id = ?")
    .bind(await sha256Hex(key), await seal(c.env, key, `key:${id}:master`), id)
    .run();
  return c.json({ ok: true, key }, 201);
});

authRoutes.delete("/master-key", requireUser, async (c) => {
  await c.env.DB.prepare("UPDATE users SET master_key_hash = NULL, master_key_sealed = NULL WHERE id = ?").bind(c.get("user").id).run();
  return c.json({ ok: true });
});
