import type { Env } from "./env";
import type { DestinationAddress, SendingDomain } from "../shared/types";

const API = "https://api.cloudflare.com/client/v4";

export class CfApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: number,
  ) {
    super(message);
  }
}

interface CfEnvelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
  result_info?: { page: number; total_pages: number };
}

// ---- token: optional CF_API_TOKEN secret, else the one connected from the dashboard (D1) ----

const TOKEN_KEY = "cf_api_token";

/** True for a real-looking secret value ("none"/blank placeholders from the deploy form don't count). */
function usableToken(t: string | undefined): t is string {
  return !!t && t.trim().length > 8;
}

let tokenCache: { at: number; token: string | null } | null = null;

export type TokenSource = "env" | "dashboard" | null;

async function resolveToken(env: Env): Promise<{ token: string | null; source: TokenSource }> {
  if (usableToken(env.CF_API_TOKEN)) return { token: env.CF_API_TOKEN.trim(), source: "env" };
  // Very short TTL: another isolate may have connected/disconnected since we last looked.
  if (!tokenCache || Date.now() - tokenCache.at > 5_000) {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(TOKEN_KEY).first<{ value: string }>();
    tokenCache = { at: Date.now(), token: row?.value ?? null };
  }
  return tokenCache.token ? { token: tokenCache.token, source: "dashboard" } : { token: null, source: null };
}

export async function tokenSource(env: Env): Promise<TokenSource> {
  return (await resolveToken(env)).source;
}

export async function tokenConfigured(env: Env): Promise<boolean> {
  return (await tokenSource(env)) !== null;
}

export async function saveToken(env: Env, token: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  )
    .bind(TOKEN_KEY, token, Date.now())
    .run();
  bustCaches();
}

export async function clearToken(env: Env): Promise<void> {
  await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(TOKEN_KEY).run();
  bustCaches();
}

/** Which required permission a candidate token is missing. */
export type TokenProblem = "token" | "zone" | "routing";

export class TokenCheckError extends Error {
  constructor(
    public problem: TokenProblem,
    message: string,
  ) {
    super(message);
  }
}

export interface TokenInspection {
  account: { id: string; name: string | null };
  domains: number;
  addresses: number;
  verified: number;
  /** Whether the token can also read Email Sending status (nice to have: marks domains "ready to send"). */
  sending_readable: boolean;
}

/** Cloudflare answers 403 for both "no such token" and "token lacks permission"; only the code/message tells them apart. */
const isInvalidToken = (e: unknown) =>
  e instanceof CfApiError && ([1000, 6003, 6111].includes(e.code ?? 0) || /invalid (access|api) token|invalid request headers|invalid format/i.test(e.message));

const isAuthError = (e: unknown) => e instanceof CfApiError && (e.status === 400 || e.status === 401 || e.status === 403);

/**
 * Check a candidate token before saving it, and say exactly which permission is missing:
 * Zone › Zone › Read (needed to list domains) and Account › Email Routing Addresses › Edit (list/add inboxes).
 */
export async function inspectToken(env: Env, token: string): Promise<TokenInspection> {
  const probe = { ...env, CF_API_TOKEN: token, CF_ACCOUNT_ID: env.CF_ACCOUNT_ID } as Env;
  try {
    let zones: Zone[];
    try {
      zones = await listZones(probe);
    } catch (e) {
      if (isInvalidToken(e)) throw new TokenCheckError("token", "Cloudflare didn't accept this token. Copy it again in full.");
      if (isAuthError(e)) throw new TokenCheckError("zone", "This token can't read your domains.");
      throw e;
    }
    if (zones.length === 0) throw new TokenCheckError("zone", "This token doesn't cover any of your domains.");
    const account = await resolveAccount(probe);
    let addresses: Omit<DestinationAddress, "used_by">[];
    try {
      addresses = await listDestinations(probe);
    } catch (e) {
      if (isAuthError(e)) throw new TokenCheckError("routing", "This token can't manage inboxes.");
      throw e;
    }
    let sending_readable = false;
    try {
      await cf(probe, `/zones/${zones[0].id}/email/sending/subdomains`);
      sending_readable = true;
    } catch {
      /* optional */
    }
    return { account, domains: zones.length, addresses: addresses.length, verified: addresses.filter((a) => a.verified).length, sending_readable };
  } finally {
    bustCaches(); // the probe filled the caches with the candidate token's view
  }
}

async function cf<T>(env: Env, path: string, init?: RequestInit): Promise<CfEnvelope<T>> {
  const { token } = await resolveToken(env);
  if (!token) throw new CfApiError("No Cloudflare API token connected. Connect your account in Settings.", 400);
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  let body: CfEnvelope<T> | null = null;
  try {
    body = (await res.json()) as CfEnvelope<T>;
  } catch {
    /* non-JSON error */
  }
  if (!res.ok || !body?.success) {
    const e = body?.errors?.[0];
    throw new CfApiError(e?.message ?? `Cloudflare API error (${res.status})`, res.status, e?.code);
  }
  return body;
}

interface Zone {
  id: string;
  name: string;
  account: { id: string; name: string };
}

let zonesCache: { at: number; zones: Zone[] } | null = null;

async function listZones(env: Env): Promise<Zone[]> {
  if (zonesCache && Date.now() - zonesCache.at < 60_000) return zonesCache.zones;
  const zones: Zone[] = [];
  for (let page = 1; page <= 3; page++) {
    const r = await cf<Zone[]>(env, `/zones?per_page=50&page=${page}&status=active`);
    zones.push(...r.result);
    if (!r.result_info || page >= r.result_info.total_pages) break;
  }
  zonesCache = { at: Date.now(), zones };
  return zones;
}

let accountCache: { id: string; name: string | null } | null = null;

export async function resolveAccount(env: Env): Promise<{ id: string; name: string | null }> {
  if (env.CF_ACCOUNT_ID?.trim()) return { id: env.CF_ACCOUNT_ID.trim(), name: null };
  if (accountCache) return accountCache;
  // Zones carry their account, so Zone:Read is enough to discover it.
  try {
    const zones = await listZones(env);
    if (zones[0]) return (accountCache = { id: zones[0].account.id, name: zones[0].account.name });
  } catch {
    /* fall through to /accounts */
  }
  const r = await cf<{ id: string; name: string }[]>(env, "/accounts?per_page=5");
  if (r.result.length === 1) return (accountCache = { id: r.result[0].id, name: r.result[0].name });
  if (r.result.length === 0) throw new CfApiError("The API token cannot see any account. Set the CF_ACCOUNT_ID variable.", 400);
  throw new CfApiError("The API token can see several accounts. Set the CF_ACCOUNT_ID variable.", 400);
}

interface RawAddress {
  id?: string;
  tag?: string;
  email?: string;
  created?: string;
  verified?: string | null;
}

function mapAddress(a: RawAddress): Omit<DestinationAddress, "used_by"> {
  return {
    id: a.id ?? a.tag ?? a.email ?? "",
    email: (a.email ?? "").toLowerCase(),
    verified: !!a.verified,
    created: a.created ?? null,
    verified_at: a.verified ?? null,
  };
}

export async function listDestinations(env: Env): Promise<Omit<DestinationAddress, "used_by">[]> {
  const account = await resolveAccount(env);
  const out: Omit<DestinationAddress, "used_by">[] = [];
  for (let page = 1; page <= 4; page++) {
    const r = await cf<RawAddress[]>(env, `/accounts/${account.id}/email/routing/addresses?per_page=50&page=${page}`);
    out.push(...r.result.map(mapAddress));
    if (!r.result_info || page >= r.result_info.total_pages) break;
  }
  return out;
}

export async function addDestination(env: Env, email: string): Promise<Omit<DestinationAddress, "used_by">> {
  const account = await resolveAccount(env);
  const r = await cf<RawAddress>(env, `/accounts/${account.id}/email/routing/addresses`, {
    method: "POST",
    body: JSON.stringify({ email }),
  });
  return mapAddress(r.result);
}

export async function deleteDestination(env: Env, id: string): Promise<void> {
  const account = await resolveAccount(env);
  await cf(env, `/accounts/${account.id}/email/routing/addresses/${encodeURIComponent(id)}`, { method: "DELETE" });
}

let domainsCache: { at: number; domains: SendingDomain[] } | null = null;

/** Sending-enabled domains across the zones this token can see. */
export async function listSendingDomains(env: Env): Promise<SendingDomain[]> {
  if (domainsCache && Date.now() - domainsCache.at < 60_000) return domainsCache.domains;
  const zones = (await listZones(env)).slice(0, 40); // stay well under the 50-subrequest Free-plan cap
  const results = await Promise.allSettled(
    zones.map((z) =>
      cf<{ name: string; enabled: boolean }[]>(env, `/zones/${z.id}/email/sending/subdomains`).then((r) =>
        r.result.map((s) => ({ name: s.name.replace(/^\*\./, ""), zone: z.name, enabled: s.enabled })),
      ),
    ),
  );
  const domains: SendingDomain[] = [];
  for (const r of results) if (r.status === "fulfilled") domains.push(...r.value);
  domains.sort((a, b) => a.name.localeCompare(b.name));
  domainsCache = { at: Date.now(), domains };
  return domains;
}

export async function listZoneNames(env: Env): Promise<string[]> {
  return (await listZones(env)).map((z) => z.name);
}

export function bustCaches(): void {
  zonesCache = null;
  domainsCache = null;
  accountCache = null;
  tokenCache = null;
}
