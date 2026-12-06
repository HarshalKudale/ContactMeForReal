import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDestination, bustCaches, listDestinations, listSendingDomains, resolveAccount, tokenConfigured } from "../worker/cf-api";
import type { Env } from "../worker/env";

const env = { CF_API_TOKEN: "test-token-123456" } as Env;
const ok = (result: unknown, info?: object) =>
  new Response(JSON.stringify({ success: true, errors: [], result, result_info: info }), { status: 200 });

let calls: string[];
function mockFetch(routes: Record<string, (url: URL, init?: RequestInit) => Response>) {
  calls = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
    for (const [prefix, h] of Object.entries(routes)) if (url.pathname.startsWith(prefix)) return h(url, init);
    return new Response(JSON.stringify({ success: false, errors: [{ code: 7003, message: "no route" }] }), { status: 404 });
  });
}

beforeEach(() => bustCaches());
afterEach(() => vi.unstubAllGlobals());

describe("cloudflare api client", () => {
  it("treats short/placeholder tokens as not configured", () => {
    expect(tokenConfigured({ CF_API_TOKEN: "none" } as Env)).toBe(false);
    expect(tokenConfigured({} as Env)).toBe(false);
    expect(tokenConfigured(env)).toBe(true);
  });

  it("maps verified (timestamp) vs pending (null) addresses and paginates", async () => {
    mockFetch({
      "/client/v4/zones": () => ok([{ id: "z1", name: "example.com", account: { id: "acc1", name: "Acme" } }], { page: 1, total_pages: 1 }),
      "/client/v4/accounts/acc1/email/routing/addresses": (url) =>
        url.searchParams.get("page") === "1"
          ? ok([{ id: "a1", email: "Me@Gmail.com", verified: "2026-01-01T00:00:00Z" }], { page: 1, total_pages: 2 })
          : ok([{ tag: "a2", email: "pending@x.com", verified: null }], { page: 2, total_pages: 2 }),
    });
    const list = await listDestinations(env);
    expect(list).toEqual([
      { id: "a1", email: "me@gmail.com", verified: true, created: null, verified_at: "2026-01-01T00:00:00Z" },
      { id: "a2", email: "pending@x.com", verified: false, created: null, verified_at: null },
    ]);
    expect(calls.filter((c) => c.includes("/addresses")).length).toBe(2);
  });

  it("discovers the account id from the first zone", async () => {
    mockFetch({ "/client/v4/zones": () => ok([{ id: "z1", name: "a.com", account: { id: "acc9", name: "Nine" } }], { page: 1, total_pages: 1 }) });
    expect(await resolveAccount(env)).toEqual({ id: "acc9", name: "Nine" });
    expect(await resolveAccount({ ...env, CF_ACCOUNT_ID: "explicit" } as Env)).toEqual({ id: "explicit", name: null });
  });

  it("lists sending subdomains across zones, tolerating per-zone failures", async () => {
    mockFetch({
      "/client/v4/zones/z1/email/sending/subdomains": () => ok([{ name: "mail.a.com", enabled: true }, { name: "a.com", enabled: false }]),
      "/client/v4/zones/z2/email/sending/subdomains": () => new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: "denied" }] }), { status: 403 }),
      "/client/v4/zones": () => ok([{ id: "z1", name: "a.com", account: { id: "x", name: "X" } }, { id: "z2", name: "b.com", account: { id: "x", name: "X" } }], { page: 1, total_pages: 1 }),
    });
    const d = await listSendingDomains(env);
    expect(d.map((x) => `${x.name}:${x.enabled}`)).toEqual(["a.com:false", "mail.a.com:true"]);
  });

  it("surfaces Cloudflare error messages", async () => {
    mockFetch({
      "/client/v4/zones": () => ok([{ id: "z1", name: "a.com", account: { id: "acc1", name: "A" } }], { page: 1, total_pages: 1 }),
      "/client/v4/accounts/acc1/email/routing/addresses": () => new Response(JSON.stringify({ success: false, errors: [{ code: 1004, message: "Address already exists" }] }), { status: 400 }),
    });
    await expect(addDestination(env, "x@y.com")).rejects.toThrow("Address already exists");
  });
});
