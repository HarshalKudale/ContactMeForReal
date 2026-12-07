import { beforeEach, describe, expect, it } from "vitest";
import worker from "../worker/index";
import { authState } from "../worker/auth";
import { bustCaches, saveToken, tokenSource, tokenUnreadable } from "../worker/cf-api";
import type { Env } from "../worker/env";
import { hashPassword, validateNewPassword, verifyPassword } from "../worker/password";
import { migrate } from "../worker/schema";
import { sqliteD1 } from "./helpers/d1";

const ORIGIN = "https://mail.test";
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const GOOD = "a-long-random-password";
const OTHER = "another-long-password";
const OWNER = "owner@example.com";

let env: Env;
let raw: ReturnType<typeof sqliteD1>["raw"];

async function call(method: string, path: string, opts: { cookie?: string; body?: unknown; key?: string; origin?: string; env?: Env } = {}) {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
  if (opts.origin) headers.Origin = opts.origin;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await worker.fetch(new Request(ORIGIN + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }) as never, opts.env ?? env, ctx);
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}
const setup = (email = OWNER, password = GOOD) => call("POST", "/api/auth/setup", { body: { email, password } });
const login = (email = OWNER, password = GOOD) => call("POST", "/api/auth/login", { body: { email, password } });
const session = async (cookie?: string) => (await call("GET", "/api/auth/session", { cookie })).json;

beforeEach(async () => {
  const db = sqliteD1();
  raw = db.raw;
  env = { DB: db.d1, ASSETS: {}, EMAIL: {} } as unknown as Env;
  await migrate(db.d1);
  bustCaches();
});

describe("password rules and hashing", () => {
  it("requires 12+ characters and rejects placeholders", () => {
    expect(validateNewPassword("short")).toMatch(/at least 12/);
    expect(validateNewPassword("change-me-please-now")).toMatch(/placeholder/);
    expect(validateNewPassword(GOOD)).toBeNull();
  });
  it("stores a salted hash, never the password", async () => {
    const h1 = await hashPassword(GOOD);
    const h2 = await hashPassword(GOOD);
    expect(h1).not.toContain(GOOD);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword(GOOD, h1)).toBe(true);
    expect(await verifyPassword(GOOD + "x", h1)).toBe(false);
    expect(await verifyPassword(GOOD, "garbage")).toBe(false);
  });
});

describe("creating the owner account", () => {
  it("starts in setup mode; Access wins on a self-hosted instance but not in cloud mode", async () => {
    expect(await session()).toMatchObject({ mode: "setup", app_mode: "selfhosted", authenticated: false });
    const access = { ...env, ACCESS_TEAM_DOMAIN: "a.cloudflareaccess.com", ACCESS_AUD: "x" } as Env;
    expect((await authState(access)).mode).toBe("access");
    expect((await authState({ ...access, APP_MODE: "cloud" })).mode).toBe("setup");
  });

  it("validates, then signs the owner in", async () => {
    expect((await setup("not-an-email")).json.error.field).toBe("email");
    expect((await setup(OWNER, "short")).json.error.code).toBe("weak_password");
    expect((await authState(env)).mode).toBe("setup");

    const ok = await setup("  Owner@Example.com ");
    expect(ok.status).toBe(200);
    expect(await session(ok.cookie)).toMatchObject({ mode: "password", authenticated: true, email: OWNER, owner: true });
    expect(JSON.stringify(raw.prepare("SELECT * FROM users").all())).not.toContain(GOOD);
  });

  it("can only be done once, even by two at the same moment", async () => {
    const both = await Promise.all([setup("a@example.com"), setup("b@example.com")]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await setup("c@example.com")).status).toBe(409);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM users").get()).toEqual({ n: 1 });
  });

  it("honours ADMIN_EMAIL when it is set", async () => {
    env.ADMIN_EMAIL = OWNER;
    expect((await setup("intruder@example.com")).status).toBe(403);
    env.ADMIN_EMAIL = "typo-without-at-sign";
    expect((await setup()).status).toBe(403);
    env.ADMIN_EMAIL = " Owner@Example.com ";
    expect((await setup()).status).toBe(200);
  });

  it("refuses sign-in before there is an account, and requests from another site", async () => {
    expect((await login()).status).toBe(400);
    expect((await call("POST", "/api/auth/setup", { body: { email: OWNER, password: GOOD }, origin: "https://evil.test" })).status).toBe(403);
  });
});

describe("signing in", () => {
  it("needs the right email and password, and a forged cookie is nothing", async () => {
    const { cookie } = await setup();
    expect((await login()).status).toBe(200);
    for (const bad of [await login(OWNER, OTHER), await login("nobody@example.com")]) {
      expect([bad.status, bad.json.error.message]).toEqual([401, "Incorrect email or password"]);
    }
    const [name, value] = cookie.split("=");
    const [, exp, sig] = value.split(".");
    expect((await session(`${name}=usr_someoneelse.${exp}.${sig}`)).authenticated).toBe(false);
    expect((await session(`${name}=usr_admin.${Number(exp) + 60}.${sig}`)).authenticated).toBe(false);
  });

  it("slows down password guessing", async () => {
    await setup();
    for (let i = 0; i < 10; i++) expect((await login(OWNER, OTHER)).status).toBe(401);
    expect((await login()).status).toBe(429);
  });
});

describe("changing the password", () => {
  const change = (cookie: string | undefined, current: string, password: string) => call("POST", "/api/auth/password", { cookie, body: { current, password } });

  it("needs a session, the current password and a valid new one", async () => {
    const { cookie } = await setup();
    expect((await change(undefined, GOOD, OTHER)).status).toBe(401);
    expect((await change(cookie, "nope-nope-nope-nope", OTHER)).status).toBe(401);
    expect((await change(cookie, GOOD, "short")).status).toBe(400);
    expect((await change(cookie, GOOD, GOOD)).status).toBe(400);
  });

  it("ends other sessions, keeps this one, and leaves the saved Cloudflare token readable", async () => {
    const old = (await setup()).cookie;
    await saveToken(env, "dashboard-token-1234567890");
    const res = await change(old, GOOD, OTHER);
    expect(res.status).toBe(200);
    expect((await session(old)).authenticated).toBe(false);
    expect((await session(res.cookie)).authenticated).toBe(true);
    expect((await login()).status).toBe(401);
    expect((await login(OWNER, OTHER)).status).toBe(200);
    bustCaches();
    expect(await tokenSource(env)).toBe("dashboard");
    expect(await tokenUnreadable(env)).toBe(false);
  });
});

describe("guard", () => {
  it("rejects admin calls with no account yet", async () => {
    const res = await call("GET", "/api/admin/instance");
    expect([res.status, res.json.error.code]).toEqual([401, "setup_required"]);
  });
});

describe("self-hosted: one account", () => {
  it("has no way to add a second", async () => {
    const { cookie } = await setup();
    const register = await call("POST", "/api/auth/register", { body: { email: "x@example.com", password: GOOD, invite: "anything" } });
    expect([register.status, register.json.error.code]).toEqual([403, "registration_closed"]);
    for (const [method, path] of [["GET", "/api/auth/invites"], ["POST", "/api/auth/invites"], ["DELETE", "/api/auth/invites/x"]]) {
      expect((await call(method, path, { cookie, body: method === "POST" ? { email: "x@example.com" } : undefined })).status).toBe(403);
    }
  });
});

describe("cloud: invite only", () => {
  let owner: string;
  beforeEach(async () => {
    env.APP_MODE = "cloud";
    owner = (await setup()).cookie;
  });

  const invite = async (email: string) => {
    const r = await call("POST", "/api/auth/invites", { cookie: owner, body: { email } });
    expect(r.status).toBe(201);
    return { id: r.json.invite.id as string, token: new URL(r.json.url).hash.slice(1) };
  };
  const register = (token: string, email: string, password = GOOD) => call("POST", "/api/auth/register", { body: { invite: token, email, password } });
  const join = async (email: string) => {
    const r = await register((await invite(email)).token, email);
    expect(r.status).toBe(201);
    return r.cookie;
  };

  it("lets only the invited address in, once", async () => {
    expect((await register("", "ann@example.com")).status).toBe(403);
    expect((await register("made-up", "ann@example.com")).status).toBe(403);
    const { token } = await invite("Ann@Example.com");
    expect(JSON.stringify(raw.prepare("SELECT * FROM invites").all())).not.toContain(token);
    expect((await register(token, "eve@example.com")).status).toBe(403);
    expect((await register(token, "ann@example.com", "short")).status).toBe(400); // a typo doesn't use it up

    const ok = await register(token, "ann@example.com");
    expect(ok.status).toBe(201);
    expect(await session(ok.cookie)).toMatchObject({ authenticated: true, email: "ann@example.com", owner: false, app_mode: "cloud" });
    expect((await register(token, "ann@example.com", OTHER)).status).toBe(403);
    expect((await login("ann@example.com")).status).toBe(200);
  });

  it("lets a simultaneous double sign-up create one account", async () => {
    const { token } = await invite("ann@example.com");
    const both = await Promise.all([register(token, "ann@example.com"), register(token, "ann@example.com")]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 403]);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM users").get()).toEqual({ n: 2 });
  });

  it("refuses expired, revoked and replaced invites, and inviting someone who has an account", async () => {
    const old = await invite("ann@example.com");
    const fresh = await invite("ann@example.com");
    expect((await register(old.token, "ann@example.com")).status).toBe(403);
    await call("DELETE", `/api/auth/invites/${fresh.id}`, { cookie: owner });
    expect((await register(fresh.token, "ann@example.com")).status).toBe(403);
    const late = await invite("ann@example.com");
    raw.prepare("UPDATE invites SET expires_at = 1").run();
    expect((await register(late.token, "ann@example.com")).status).toBe(403);
    expect((await call("GET", "/api/auth/invites", { cookie: owner })).json.invites).toEqual([]);
    expect((await call("POST", "/api/auth/invites", { cookie: owner, body: { email: OWNER } })).status).toBe(409);
  });

  it("keeps invites and the instance for the owner", async () => {
    const ann = await join("ann@example.com");
    for (const path of ["/api/auth/invites", "/api/admin/instance", "/api/admin/inboxes", "/api/admin/messages", "/api/admin/export", "/api/admin/analytics"]) {
      const res = await call("GET", path, { cookie: ann });
      expect([path, res.status, res.json.error.code]).toEqual([path, 403, "owner_only"]);
    }
    expect((await call("POST", "/api/auth/invites", { cookie: ann, body: { email: "bob@example.com" } })).status).toBe(403);
    expect((await call("GET", "/api/admin/instance", { cookie: owner })).status).toBe(200);
  });

  it("shows each account only its own agent inboxes, messages and keys", async () => {
    const ann = await join("ann@example.com");
    const bob = await join("bob@example.com");
    const make = async (cookie: string) => (await call("POST", "/api/inboxes", { cookie, body: { name: "Support" } })).json;
    const a = await make(ann);
    const b = await make(bob); // the same slug for two people is fine
    const sent = await call("POST", `/api/inboxes/${a.inbox.id}/messages`, { key: a.ingest_key, body: { title: "private" } });
    const msg = `/api/messages/${sent.json.id}`;

    expect((await call("GET", "/api/inboxes", { cookie: bob })).json.inboxes.map((i: { id: string }) => i.id)).toEqual([b.inbox.id]);
    expect((await call("GET", "/api/inboxes", { cookie: owner })).json.inboxes).toEqual([]);

    const box = `/api/inboxes/${a.inbox.id}`;
    const attempts: [string, string, unknown?][] = [
      ["GET", box], ["PATCH", box, { name: "mine now" }], ["DELETE", box], ["POST", `${box}/rotate-key`, { which: "agent" }], ["GET", `${box}/keys`],
      ["GET", `${box}/messages`], ["POST", `${box}/claim`, { worker_id: "w" }],
      ["GET", msg], ["PATCH", msg, { status: "done" }], ["POST", `${msg}/ack`, {}], ["POST", `${msg}/nack`, { requeue: true }],
      ["POST", `${msg}/replies`, { body: "hi", sender_name: "x" }],
    ];
    for (const cookie of [bob, owner]) {
      for (const [method, path, body] of attempts) expect([method, path, (await call(method, path, { cookie, body })).status]).toEqual([method, path, 404]);
    }
    // another inbox's agent key doesn't open it either
    expect((await call("GET", msg, { key: b.agent_key })).status).toBe(401);
    expect((await call("GET", msg, { cookie: ann })).json.message).toMatchObject({ title: "private", status: "unread" });

    // a master key reaches its owner's inboxes only
    const key = (await call("POST", "/api/auth/master-key", { cookie: bob })).json.key;
    const tool = async (name: string, args: object) =>
      (await call("POST", "/mcp", { key, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } })).json.result;
    expect((await tool("list_inboxes", {})).structuredContent.inboxes.map((i: { id: string }) => i.id)).toEqual([b.inbox.id]);
    expect((await tool("get_message", { message_id: sent.json.id })).isError).toBe(true);
    expect((await call("GET", "/api/auth/master-key", { cookie: ann })).json.set).toBe(false);
  });

  it("changes one person's password without signing others out", async () => {
    const ann = await join("ann@example.com");
    const res = await call("POST", "/api/auth/password", { cookie: ann, body: { current: GOOD, password: OTHER } });
    expect(res.status).toBe(200);
    expect((await session(ann)).authenticated).toBe(false);
    expect((await session(res.cookie)).authenticated).toBe(true);
    expect((await session(owner)).authenticated).toBe(true);
  });
});
