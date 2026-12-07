import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Env } from "./env";
import { b64url, b64urlDecode, getInstanceSecret, hmac, safeEqual } from "./crypto";
import { OWNER_ID, ensureOwnerRow, getUser, type UserRow } from "./users";
import type { SessionInfo } from "../shared/types";
import { VERSION } from "./env";

const COOKIE = "ticketboard_session";
const SESSION_TTL_S = 60 * 60 * 24 * 7;

/** access: Cloudflare Access in front. password: accounts exist. setup: nobody has created the owner account yet. */
export type AuthMode = "access" | "password" | "setup";

export const isCloud = (env: Env) => (env.APP_MODE ?? "").trim().toLowerCase() === "cloud";

/** Access is one gate for one person, so it only applies to a self-hosted instance. Cloud mode has its own accounts. */
export function accessConfig(env: Env): { team: string; aud: string } | null {
  if (isCloud(env)) return null;
  const team = (env.ACCESS_TEAM_DOMAIN ?? "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const aud = (env.ACCESS_AUD ?? "").trim();
  if (team && aud) return { team, aud };
  return null;
}

export async function authState(env: Env): Promise<{ mode: AuthMode }> {
  if (accessConfig(env)) return { mode: "access" };
  return { mode: (await getUser(env, OWNER_ID))?.password_hash ? "password" : "setup" };
}

// ---- password sessions ---------------------------------------------------------------------

async function sign(env: Env, passwordHash: string, payload: string): Promise<string> {
  // The key is bound to the account's password hash, so changing the password ends that account's sessions.
  const secret = await getInstanceSecret(env);
  const key = new Uint8Array(await hmac(secret, "session-key:" + passwordHash));
  return b64url(await hmac(key, payload));
}

export async function issueSession(c: Context<{ Bindings: Env }>, user: UserRow): Promise<void> {
  const payload = `${user.id}.${Math.floor(Date.now() / 1000) + SESSION_TTL_S}`;
  const sig = await sign(c.env, user.password_hash!, payload);
  setCookie(c, COOKIE, `${payload}.${sig}`, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Strict",
    path: "/",
    maxAge: SESSION_TTL_S,
  });
}

export function clearSession(c: Context<{ Bindings: Env }>): void {
  deleteCookie(c, COOKIE, { path: "/" });
}

async function sessionUser(c: Context<{ Bindings: Env }>): Promise<UserRow | null> {
  const [id, exp, sig] = (getCookie(c, COOKIE) ?? "").split(".");
  if (!id || !exp || !sig) return null;
  if (!Number.isFinite(Number(exp)) || Number(exp) < Date.now() / 1000) return null;
  const user = await getUser(c.env, id);
  if (!user?.password_hash) return null;
  return (await safeEqual(sig, await sign(c.env, user.password_hash, `${id}.${exp}`))) ? user : null;
}

// ---- Cloudflare Access JWT -----------------------------------------------------------------

interface Jwk extends JsonWebKey {
  kid?: string;
}
let jwksCache: { team: string; keys: Jwk[]; at: number } | null = null;

async function getJwks(team: string, force = false): Promise<Jwk[]> {
  if (!force && jwksCache && jwksCache.team === team && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Could not fetch Access certs (${res.status})`);
  const body = (await res.json()) as { keys?: Jwk[] };
  jwksCache = { team, keys: body.keys ?? [], at: Date.now() };
  return jwksCache.keys;
}

export async function verifyAccessJwt(env: Env, token: string): Promise<{ email?: string } | null> {
  const cfg = accessConfig(env);
  if (!cfg) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0]))) as { kid?: string; alg?: string };
    const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1]))) as {
      aud?: string | string[];
      iss?: string;
      exp?: number;
      nbf?: number;
      email?: string;
    };
    if (header.alg !== "RS256") return null;
    let keys = await getJwks(cfg.team);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      keys = await getJwks(cfg.team, true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      b64urlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!ok) return null;
    const now = Date.now() / 1000;
    if (claims.exp && claims.exp < now) return null;
    if (claims.nbf && claims.nbf > now + 30) return null;
    if (claims.iss !== `https://${cfg.team}`) return null;
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(cfg.aud)) return null;
    return { email: claims.email };
  } catch {
    return null;
  }
}

// ---- unified entry points ------------------------------------------------------------------

export interface SignedIn {
  id: string;
  email?: string;
  owner: boolean;
}

declare module "hono" {
  interface ContextVariableMap {
    /** Set by `requireUser` and `requireOwner`. */
    user: SignedIn;
  }
}

async function identify(c: Context<{ Bindings: Env }>): Promise<{ mode: AuthMode; user: SignedIn | null }> {
  const { mode } = await authState(c.env);
  if (mode === "setup") return { mode, user: null };
  if (mode === "access") {
    const token = c.req.header("Cf-Access-Jwt-Assertion") ?? getCookie(c, "CF_Authorization") ?? "";
    const id = token ? await verifyAccessJwt(c.env, token) : null;
    return { mode, user: id ? { id: await ensureOwnerRow(c.env), email: id.email, owner: true } : null };
  }
  const row = await sessionUser(c);
  return { mode, user: row ? { id: row.id, email: row.email, owner: row.id === OWNER_ID } : null };
}

export const currentUser = async (c: Context<{ Bindings: Env }>) => (await identify(c)).user;

export async function currentSession(c: Context<{ Bindings: Env }>): Promise<SessionInfo> {
  const { mode, user } = await identify(c);
  return {
    mode, app_mode: isCloud(c.env) ? "cloud" : "selfhosted", authenticated: !!user,
    ...(user ? { email: user.email, owner: user.owner } : {}), version: VERSION,
  };
}

/** CSRF defence in depth on top of SameSite=Strict: state-changing requests made with a session must be same-origin. */
export function isCrossOriginWrite(c: Context<{ Bindings: Env }>): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(c.req.method)) return false;
  const origin = c.req.header("Origin");
  return !!origin && origin !== new URL(c.req.url).origin;
}

const guard = (ownerOnly: boolean): MiddlewareHandler<{ Bindings: Env }> => async (c, next) => {
  const { mode, user } = await identify(c);
  const fail = (status: 401 | 403, code: string, message: string) => c.json({ ok: false, error: { code, message } }, status);
  if (!user) return fail(401, mode === "setup" ? "setup_required" : "unauthenticated", "Authentication required");
  if (isCrossOriginWrite(c)) return fail(403, "bad_origin", "Cross-origin request blocked");
  if (ownerOnly && !user.owner) return fail(403, "owner_only", "Only the owner of this instance can do that.");
  c.set("user", user);
  await next();
};

/** Any signed-in account. */
export const requireUser = guard(false);
/** Only the owner: everything about the instance itself, and the form and webhook inboxes. */
export const requireOwner = guard(true);
