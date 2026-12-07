import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/env";
import { addAgentInbox, migrate } from "../worker/schema";
import { sqliteD1 } from "./helpers/d1";

// Everything goes through the Worker's real `fetch`, so routing, schema setup and auth are exercised too.
const ORIGIN = "https://mail.test";
const deferred: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void deferred.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
/** Waits for everything the Worker left running after its responses (webhook deliveries). */
const settle = () => Promise.all(deferred.splice(0));

let env: Env;
let raw: ReturnType<typeof sqliteD1>["raw"];
let cookie: string;

async function call(method: string, path: string, opts: { key?: string; session?: boolean; body?: unknown; type?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
  if (opts.session) headers.Cookie = cookie;
  if (opts.body !== undefined) headers["Content-Type"] = opts.type ?? "application/json";
  const body = opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  const res = await worker.fetch(new Request(ORIGIN + path, { method, headers, body }) as never, env, ctx);
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
}

async function makeInbox(name = "Triage", extra: object = {}) {
  const r = await call("POST", "/api/inboxes", { session: true, body: { name, ...extra } });
  expect(r.status).toBe(201);
  return { id: r.json.inbox.id as string, slug: r.json.inbox.slug as string, ingest: r.json.ingest_key as string, agent: r.json.agent_key as string };
}
type Box = Awaited<ReturnType<typeof makeInbox>>;

async function send(box: Box, body: unknown = { title: "Job" }) {
  const r = await call("POST", `/api/inboxes/${box.id}/messages`, { key: box.ingest, body });
  expect(r.status).toBe(201);
  return r.json.id as string;
}
const claim = (box: Box, worker_id = "a1", extra: object = {}) => call("POST", `/api/inboxes/${box.id}/claim`, { key: box.agent, body: { worker_id, ...extra } });
const get = async (box: Box, id: string) => (await call("GET", `/api/messages/${id}`, { key: box.agent })).json.message;

beforeEach(async () => {
  const db = sqliteD1();
  raw = db.raw;
  env = { DB: db.d1, ASSETS: {}, EMAIL: {} } as unknown as Env;
  await migrate(db.d1);
  const res = await worker.fetch(new Request(`${ORIGIN}/api/admin/setup`, { method: "POST", body: JSON.stringify({ password: "correct horse battery" }) }) as never, env, ctx);
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0];
});

describe("inboxes", () => {
  it("creates one for the signed-in admin, shows the keys once and stores only hashes", async () => {
    const box = await makeInbox("Contact Form!");
    expect(box.slug).toBe("contact-form");
    expect(box.ingest).not.toBe(box.agent);
    const row = raw.prepare("SELECT * FROM inboxes").get() as Record<string, string>;
    expect(row.user_id).toBe("usr_admin");
    expect(JSON.stringify(row)).not.toContain(box.ingest);
    expect(JSON.stringify(row)).not.toContain(box.agent);
    const list = await call("GET", "/api/inboxes", { session: true });
    expect(list.json.inboxes).toEqual([expect.objectContaining({ id: box.id, unread_count: 0 })]);
    expect(JSON.stringify(list.json)).not.toContain("hash");
  });

  it("needs a session, refuses a duplicate slug and another site's request", async () => {
    expect((await call("POST", "/api/inboxes", { body: { name: "X" } })).status).toBe(401);
    expect((await call("GET", "/api/inboxes")).status).toBe(401);
    await makeInbox("Same");
    expect((await call("POST", "/api/inboxes", { session: true, body: { name: "same" } })).status).toBe(409);
    expect((await call("POST", "/api/inboxes", { session: true, body: { name: "Y" }, headers: { Origin: "https://evil.test" } })).status).toBe(403);
  });

  it("keeps registration closed", async () => {
    expect((await call("POST", "/api/auth/register", { body: { email: "a@b.co" } })).status).toBe(403);
  });
});

describe("ingest", () => {
  const stored = (id: string) => raw.prepare("SELECT * FROM inbox_messages WHERE id = ?").get(id) as Record<string, unknown>;

  it("stores JSON as sent and takes the title from it", async () => {
    const box = await makeInbox();
    const body = '{ "event": "deploy", "nested": { "ok": true } }';
    const id = await send(box, body);
    expect(stored(id)).toMatchObject({ content_type: "json", payload: body, title: "deploy", status: "unread", attempts: 0 });
  });

  it("turns a form into JSON, keeping repeated and odd field names", async () => {
    const box = await makeInbox();
    const r = await call("POST", `/api/inboxes/${box.id}/messages?key=${box.ingest}`, { type: "application/x-www-form-urlencoded", body: "subject=Hi&tag=a&tag=b&__proto__=x" });
    expect(r.status).toBe(201);
    expect(r.json.title).toBe("Hi");
    expect(stored(r.json.id).content_type).toBe("form");
    expect(stored(r.json.id).payload).toBe('{"subject":"Hi","tag":["a","b"],"__proto__":"x"}');
  });

  it("accepts Markdown and text, preferring a heading, then headers over both", async () => {
    const box = await makeInbox();
    const md = await call("POST", `/api/inboxes/${box.id}/messages`, { key: box.agent, type: "text/markdown; charset=utf-8", body: "intro\n\n## Report\nall good" });
    expect(md.json.title).toBe("Report");
    const txt = await call("POST", `/api/inboxes/${box.id}/messages`, { key: box.ingest, type: "text/plain", body: "first line\nsecond", headers: { "X-Title": "Given", "X-Source": "cron" } });
    expect(stored(txt.json.id)).toMatchObject({ content_type: "text", title: "Given", source: "cron" });
    expect((await call("POST", `/api/inboxes/${box.id}/messages`, { key: box.ingest, body: "[1,2]" })).json.title).toBe("New message");
  });

  it("refuses bad bodies, unknown types, wrong keys and an agent key in the address", async () => {
    const box = await makeInbox();
    const other = await makeInbox("Other");
    const url = `/api/inboxes/${box.id}/messages`;
    expect((await call("POST", url, { key: box.ingest, body: "{nope" })).status).toBe(400);
    expect((await call("POST", url, { key: box.ingest, body: "x", type: "application/xml" })).status).toBe(415);
    expect((await call("POST", url, { key: box.ingest, body: "x".repeat(70_000), type: "text/plain" })).status).toBe(413);
    expect((await call("POST", url, { body: {} })).status).toBe(401);
    expect((await call("POST", url, { key: other.ingest, body: {} })).status).toBe(401);
    expect((await call("POST", `${url}?key=${box.agent}`, { body: {} })).status).toBe(403);
    expect((await call("POST", "/api/inboxes/inb_none/messages", { key: box.ingest, body: {} })).status).toBe(404);
  });

  it("rate limits each key on its own", async () => {
    const box = await makeInbox();
    for (let i = 0; i < 60; i++) await send(box);
    const over = await call("POST", `/api/inboxes/${box.id}/messages`, { key: box.ingest, body: {} });
    expect(over.status).toBe(429);
    expect(over.headers.get("Retry-After")).toBeTruthy();
    expect((await call("POST", `/api/inboxes/${box.id}/messages`, { key: box.agent, body: {} })).status).toBe(201);
  });
});

describe("who can read", () => {
  it("lets the agent key and the admin in, but not the ingest key or another inbox's key", async () => {
    const box = await makeInbox();
    const other = await makeInbox("Other");
    const id = await send(box);
    for (const path of [`/api/inboxes/${box.id}/messages`, `/api/messages/${id}`]) {
      expect((await call("GET", path, { key: box.agent })).status).toBe(200);
      expect((await call("GET", path, { session: true })).status).toBe(200);
      expect((await call("GET", path, { key: box.ingest })).status).toBe(403);
      expect((await call("GET", path, { key: other.agent })).status).toBe(401);
      expect((await call("GET", path, { key: other.agent, session: true })).status).toBe(401);
      expect((await call("GET", path)).status).toBe(401);
    }
    expect((await call("POST", `/api/inboxes/${box.id}/claim`, { key: box.ingest, body: { worker_id: "x" } })).status).toBe(403);
  });

  it("hides another user's inbox from the admin session", async () => {
    const box = await makeInbox();
    const id = await send(box);
    raw.exec("INSERT INTO users (id, email, created_at) VALUES ('usr_2', 'b@b.co', 0)");
    raw.exec("UPDATE inboxes SET user_id = 'usr_2'");
    expect((await call("GET", `/api/messages/${id}`, { session: true })).status).toBe(404);
    expect((await call("PATCH", `/api/messages/${id}`, { session: true, body: { status: "done" } })).status).toBe(404);
    expect((await call("GET", "/api/inboxes", { session: true })).json.inboxes).toEqual([]);
  });
});

describe("claim, ack, nack", () => {
  it("hands out the oldest first, never the same one twice, then answers 204", async () => {
    const box = await makeInbox();
    const first = await send(box);
    const second = await send(box);
    const [a, b] = await Promise.all([claim(box, "a1"), claim(box, "a2")]);
    expect([a.json.message.id, b.json.message.id].sort()).toEqual([first, second].sort());
    expect((await claim(box, "a3")).status).toBe(204);
    expect(await get(box, first)).toMatchObject({ status: "claimed", attempts: 1 });
  });

  it("gives an expired claim to someone else, and the late worker can't finish it", async () => {
    const box = await makeInbox();
    const id = await send(box);
    await claim(box, "slow");
    raw.exec("UPDATE inbox_messages SET claim_expires_at = 1");
    const again = await claim(box, "fast");
    expect(again.json.message).toMatchObject({ id, claimed_by: "fast", attempts: 2 });
    expect((await call("POST", `/api/messages/${id}/ack`, { key: box.agent, body: { worker_id: "slow" } })).status).toBe(409);
    const ok = await call("POST", `/api/messages/${id}/ack`, { key: box.agent, body: { worker_id: "fast", result: "sorted" } });
    expect(ok.json.message).toMatchObject({ status: "done", result: "sorted", claimed_by: null, claim_expires_at: null });
    expect((await call("POST", `/api/messages/${id}/ack`, { key: box.agent })).status).toBe(409);
  });

  it("requeues or fails on nack", async () => {
    const box = await makeInbox();
    const id = await send(box);
    await claim(box);
    const back = await call("POST", `/api/messages/${id}/nack`, { key: box.agent, body: { requeue: true, reason: "busy" } });
    expect(back.json.message).toMatchObject({ status: "unread", result: "busy", claimed_by: null });
    await claim(box);
    const dead = await call("POST", `/api/messages/${id}/nack`, { key: box.agent, body: { requeue: false, reason: "bad input" } });
    expect(dead.json.message).toMatchObject({ status: "failed", attempts: 2, result: "bad input" });
    expect((await claim(box)).status).toBe(204);
  });

  it("validates its input and doesn't treat broken JSON as empty", async () => {
    const box = await makeInbox("Short", { default_lease_seconds: 60 });
    const id = await send(box);
    expect((await call("POST", `/api/inboxes/${box.id}/claim`, { key: box.agent })).status).toBe(400);
    expect((await claim(box, "a", { lease_seconds: 0 })).status).toBe(400);
    const claimed = await claim(box);
    expect(claimed.json.message.claim_expires_at - claimed.json.message.updated_at).toBe(60_000);
    expect((await call("POST", `/api/messages/${id}/ack`, { key: box.agent, body: '{"worker_id":' })).status).toBe(400);
    expect((await call("POST", `/api/messages/${id}/nack`, { key: box.agent, body: {} })).status).toBe(400);
    expect((await get(box, id)).status).toBe("claimed");
  });
});

describe("manual moves and replies", () => {
  it("lets the admin hold a message and release it", async () => {
    const box = await makeInbox();
    const id = await send(box);
    const held = await call("PATCH", `/api/messages/${id}`, { session: true, body: { status: "claimed" } });
    expect(held.json.message).toMatchObject({ status: "claimed", claimed_by: "human", claim_expires_at: null });
    expect((await claim(box)).status).toBe(204);
    const freed = await call("PATCH", `/api/messages/${id}`, { session: true, body: { status: "unread" } });
    expect(freed.json.message).toMatchObject({ status: "unread", claimed_by: null });
    expect((await call("PATCH", `/api/messages/${id}`, { key: box.agent, body: { status: "done" } })).status).toBe(401);
  });

  it("leaves an agent's claim alone when it's moved to the column it's already in", async () => {
    const box = await makeInbox();
    const id = await send(box);
    const before = (await claim(box, "a1")).json.message;
    const same = await call("PATCH", `/api/messages/${id}`, { session: true, body: { status: "claimed" } });
    expect(same.json.message).toMatchObject({ claimed_by: "a1", claim_expires_at: before.claim_expires_at });
  });

  it("threads replies, labels them by how the sender signed in, and reopens only finished work", async () => {
    const box = await makeInbox();
    const id = await send(box);
    await claim(box);
    const url = `/api/messages/${id}/replies`;
    const early = await call("POST", url, { key: box.agent, body: { body: "looking", sender_name: "a1", sender_type: "human", reopen: true } });
    expect(early.json).toMatchObject({ status: "claimed", reply: { sender_type: "agent" } });
    await call("POST", `/api/messages/${id}/ack`, { key: box.agent });
    const note = await call("POST", url, { session: true, body: { body: "thanks", sender_name: "Sam" } });
    expect(note.json).toMatchObject({ status: "done", reply: { sender_type: "human" } });
    const again = await call("POST", url, { session: true, body: { body: "look again", sender_name: "Sam", reopen: true } });
    expect(again.json.status).toBe("unread");
    const reclaimed = (await claim(box, "a2")).json.message;
    expect(reclaimed.replies.map((r: { body: string }) => r.body)).toEqual(["looking", "thanks", "look again"]);
    expect((await call("POST", url, { key: box.agent, body: { body: "x" } })).status).toBe(400);
  });
});

describe("migration v7", () => {
  it("is safe to run again, leaves the form tables alone and cascades from the inbox", async () => {
    const box = await makeInbox();
    const id = await send(box);
    await call("POST", `/api/messages/${id}/replies`, { key: box.agent, body: { body: "hi", sender_name: "a" } });
    await addAgentInbox(env.DB);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM inbox_messages").get()).toEqual({ n: 1 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM messages").get()).toEqual({ n: 0 });
    raw.exec("DELETE FROM inboxes");
    expect(raw.prepare("SELECT COUNT(*) AS n FROM inbox_messages").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM message_replies").get()).toEqual({ n: 0 });
  });
});

describe("inbox settings", () => {
  it("renames, deletes with everything in it, and rotates a key so the old one stops working", async () => {
    const box = await makeInbox();
    await send(box);
    const url = `/api/inboxes/${box.id}`;
    const renamed = await call("PATCH", url, { session: true, body: { name: "Renamed", default_lease_seconds: 30 } });
    expect(renamed.json.inbox).toMatchObject({ name: "Renamed", slug: box.slug, default_lease_seconds: 30 });
    expect((await call("GET", url, { session: true })).json.counts).toEqual({ unread: 1, claimed: 0, done: 0, failed: 0 });

    const rotated = await call("POST", `${url}/rotate-key`, { session: true, body: { which: "ingest" } });
    expect((await call("POST", `${url}/messages`, { key: box.ingest, body: {} })).status).toBe(401);
    expect((await call("POST", `${url}/messages`, { key: rotated.json.key, body: {} })).status).toBe(201);
    expect((await call("GET", `${url}/messages`, { key: box.agent })).status).toBe(200);

    expect((await call("DELETE", url, { key: box.agent })).status).toBe(401);
    expect((await call("DELETE", url, { session: true })).status).toBe(200);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM inbox_messages").get()).toEqual({ n: 0 });
    expect((await call("GET", url, { session: true })).status).toBe(404);
  });

  it("only accepts a public https address to forward to", async () => {
    const box = await makeInbox();
    const url = `/api/inboxes/${box.id}`;
    for (const bad of ["http://example.com/h", "https://127.0.0.1/h", "https://0x7f000001/", "https://[::1]/", "https://localhost/", "https://db.internal/x", "https://user:pw@example.com/", "https://mail.test/api", "nope"]) {
      expect((await call("PATCH", url, { session: true, body: { forward_url: bad } })).status, bad).toBe(400);
    }
    const ok = await call("PATCH", url, { session: true, body: { forward_url: "https://hooks.example.com:8443/a?b=1" } });
    expect(ok.json.inbox.forward_url).toBe("https://hooks.example.com:8443/a?b=1");
    expect((await call("PATCH", url, { session: true, body: { forward_events: ["message.deleted"] } })).status).toBe(400);
  });
});

describe("webhook forwarding", () => {
  let sent: { url: string; headers: Record<string, string>; body: string }[];
  let answer: number;

  beforeEach(() => {
    sent = [];
    answer = 200;
    deferred.length = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(init.redirect).toBe("manual");
      sent.push({ url, headers: init.headers as Record<string, string>, body: init.body as string });
      return new Response(null, { status: answer });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const configure = (box: Box, body: object) => call("PATCH", `/api/inboxes/${box.id}`, { session: true, body });
  const settings = async (box: Box) => (await call("GET", `/api/inboxes/${box.id}`, { session: true })).json.inbox;

  it("sends new messages signed over timestamp and body, with the secret stored encrypted", async () => {
    const box = await makeInbox();
    const set = await configure(box, { forward_url: "https://hooks.example.com/in", generate_forward_secret: true });
    const secret = set.json.forward_secret as string;
    expect(secret).toMatch(/^whsec_/);
    expect(JSON.stringify(raw.prepare("SELECT * FROM inboxes").get())).not.toContain(secret);
    expect(JSON.stringify(await settings(box))).not.toContain(secret);

    const id = await send(box, { title: "Ping" });
    await settle();
    expect(sent).toHaveLength(1);
    const [req] = sent;
    expect(req.url).toBe("https://hooks.example.com/in");
    expect(JSON.parse(req.body)).toMatchObject({ event: "message.created", inbox_id: box.id, message: { id, title: "Ping", status: "unread" } });
    const expected = createHmac("sha256", secret).update(`${req.headers["X-Inbox-Timestamp"]}.${req.body}`).digest("hex");
    expect(req.headers["X-Inbox-Signature"]).toBe(`sha256=${expected}`);
    expect(await settings(box)).toMatchObject({ forward_last_status: "ok", forward_last_error: null });
  });

  it("sends only the chosen events, with the reply's sender so an agent can skip its own", async () => {
    const box = await makeInbox();
    await configure(box, { forward_url: "https://hooks.example.com/in", forward_events: ["message.replied"] });
    const id = await send(box);
    await settle();
    expect(sent).toHaveLength(0);
    await call("POST", `/api/messages/${id}/replies`, { key: box.agent, body: { body: "done", sender_name: "bot" } });
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0].headers["X-Inbox-Signature"]).toBeUndefined();
    expect(JSON.parse(sent[0].body)).toMatchObject({ event: "message.replied", reply: { sender_type: "agent", sender_name: "bot" } });
  });

  it("records a failure without affecting the sender, retrying only server errors", async () => {
    const box = await makeInbox();
    await configure(box, { forward_url: "https://hooks.example.com/in" });
    answer = 503;
    await send(box);
    await settle();
    expect(sent).toHaveLength(2);
    expect(await settings(box)).toMatchObject({ forward_last_status: "failed", forward_last_error: "The address answered 503." });
    sent.length = 0;
    answer = 302;
    await send(box);
    await settle();
    expect(sent).toHaveLength(1);
    expect((await settings(box)).forward_last_error).toContain("redirect");
  });

  it("never sends unsigned when the stored secret can't be read", async () => {
    const box = await makeInbox();
    await configure(box, { forward_url: "https://hooks.example.com/in", forward_secret: "pasted-secret" });
    raw.exec("UPDATE inboxes SET forward_secret = 'v2:broken'");
    await send(box);
    await settle();
    expect(sent).toHaveLength(0);
    expect((await settings(box)).forward_last_status).toBe("failed");
  });
});

describe("limits", () => {
  it("stops a reply loop without stopping people from replying", async () => {
    const box = await makeInbox();
    const url = `/api/messages/${await send(box)}/replies`;
    const reply = (who: { key?: string; session?: boolean }) => call("POST", url, { ...who, body: { body: "ping", sender_name: "x" } });
    for (let i = 0; i < 60; i++) expect((await reply({ key: box.agent })).status).toBe(201);
    expect((await reply({ key: box.agent })).status).toBe(429);
    expect((await reply({ session: true })).status).toBe(201);
  });

  it("stops counting at 1000", async () => {
    const box = await makeInbox();
    const insert = raw.prepare("INSERT INTO inbox_messages (id, inbox_id, content_type, payload, created_at, updated_at) VALUES (?, ?, 'text', 'x', 1, 1)");
    for (let i = 0; i < 1005; i++) insert.run(`msg_${i}`, box.id);
    expect((await call("GET", `/api/inboxes/${box.id}`, { session: true })).json.counts).toEqual({ unread: 1000, claimed: 0, done: 0, failed: 0 });
    expect((await call("GET", "/api/inboxes", { session: true })).json.inboxes[0].unread_count).toBe(1000);
  });

  it("claims the oldest across new messages and expired leases", async () => {
    const box = await makeInbox();
    const older = await send(box);
    const newer = await send(box);
    raw.prepare("UPDATE inbox_messages SET created_at = 1, status = 'claimed', claimed_by = 'gone', claim_expires_at = 1 WHERE id = ?").run(older);
    expect((await claim(box)).json.message.id).toBe(older);
    expect((await claim(box)).json.message.id).toBe(newer);
    expect((await claim(box)).status).toBe(204);
  });
});
