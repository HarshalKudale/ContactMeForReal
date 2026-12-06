import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Env } from "./env";
import { b64url, b64urlDecode, getInstanceSecret, hmac, safeEqual } from "./crypto";
import type { SessionInfo } from "../shared/types";
import { VERSION } from "./env";

const COOKIE = "cmfr_session";
const SESSION_TTL_S = 60 * 60 * 24 * 7;
const PLACEHOLDERS = ["change-me", "changeme", "password", "example", "your-password"];

export type AuthMode = "access" | "password" | "locked";

export function accessConfig(env: Env): { team: string; aud: string } | null {
  const team = (env.ACCESS_TEAM_DOMAIN ?? "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const aud = (env.ACCESS_AUD ?? "").trim();
  if (team && aud) return { team, aud };
  return null;
}

export function passwordProblem(env: Env): string | null {
  const pw = env.ADMIN_PASSWORD ?? "";
  if (!pw) return "ADMIN_PASSWORD is not set.";
  if (pw.length < 12) return "ADMIN_PASSWORD must be at least 12 characters.";
  if (PLACEHOLDERS.some((p) => pw.toLowerCase().startsWith(p))) return "ADMIN_PASSWORD is still a placeholder value.";
  return null;
}

export function authMode(env: Env): AuthMode {
  if (accessConfig(env)) return "access";
  return passwordProblem(env) ? "locked" : "password";
}

// ---- password sessions ---------------------------------------------------------------------

async function sessionKey(env: Env): Promise<Uint8Array> {
  // Bound to ADMIN_PASSWORD so rotating the password invalidates every session.
  const secret = await getInstanceSecret(env);
  return new Uint8Array(await hmac(secret, "session-key:" + (env.ADMIN_PASSWORD ?? "")));
}

async function sign(env: Env, payload: string): Promise<string> {
  return b64url(await hmac(await sessionKey(env), payload));
}

export async function issueSession(c: Context<{ Bindings: Env }>): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_S;
  const payload = String(exp);
  const sig = await sign(c.env, payload);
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

async function hasValidSession(c: Context<{ Bindings: Env }>): Promise<boolean> {
  const raw = getCookie(c, COOKIE);
  if (!raw) return false;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig) return false;
  const exp = Number(payload);
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  return safeEqual(sig, await sign(c.env, payload));
}

export async function checkPassword(env: Env, attempt: string): Promise<boolean> {
  if (passwordProblem(env)) return false;
  return safeEqual(attempt, env.ADMIN_PASSWORD!);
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

export async function currentSession(c: Context<{ Bindings: Env }>): Promise<SessionInfo> {
  const mode = authMode(c.env);
  if (mode === "locked") {
    return { mode, authenticated: false, reason: passwordProblem(c.env) ?? "Dashboard auth is not configured.", version: VERSION };
  }
  if (mode === "access") {
    const token = c.req.header("Cf-Access-Jwt-Assertion") ?? getCookie(c, "CF_Authorization") ?? "";
    const id = token ? await verifyAccessJwt(c.env, token) : null;
    return { mode, authenticated: !!id, email: id?.email, version: VERSION };
  }
  return { mode, authenticated: await hasValidSession(c), version: VERSION };
}

/** Guards every /api/admin/* route except session + login. */
export const requireAdmin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const session = await currentSession(c);
  if (!session.authenticated) {
    return c.json({ ok: false, error: { code: session.mode === "locked" ? "locked" : "unauthenticated", message: "Authentication required" } }, 401);
  }
  // CSRF defence in depth on top of SameSite=Strict: state-changing requests must be same-origin.
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("Origin");
    if (origin && origin !== new URL(c.req.url).origin) {
      return c.json({ ok: false, error: { code: "bad_origin", message: "Cross-origin request blocked" } }, 403);
    }
  }
  await next();
};
