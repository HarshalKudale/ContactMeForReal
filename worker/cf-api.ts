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

async function cf<T>(env: Env, path: string, init?: RequestInit): Promise<CfEnvelope<T>> {
  if (!env.CF_API_TOKEN) throw new CfApiError("CF_API_TOKEN is not configured", 400);
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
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

export function tokenConfigured(env: Env): boolean {
  return !!env.CF_API_TOKEN && env.CF_API_TOKEN.length > 8;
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
  if (r.result.length === 0) throw new CfApiError("The API token cannot see any account. Set CF_ACCOUNT_ID.", 400);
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
}
