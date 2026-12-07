import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bustCaches } from "../worker/cf-api";
import { bustResendCache } from "../worker/resend-api";
import { testApp } from "./helpers/app";

const RESEND_KEY = "re_" + "k".repeat(30);
const TOPIC = "my-secret-topic";
let sent: { url: string; body: any }[];
let fail = false;

beforeEach(() => {
  sent = [];
  fail = false;
  bustCaches();
  bustResendCache();
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? "null")) });
    return fail ? Response.json({ statusCode: 403, name: "validation_error", message: "The example.com domain is not verified." }, { status: 403 }) : Response.json({ id: "x" });
  });
});
afterEach(() => vi.unstubAllGlobals());

const emails = () => sent.filter((s) => s.url.includes("resend.com/emails"));
const pushes = () => sent.filter((s) => s.url.startsWith("https://ntfy.sh"));
const EMAIL_ON = { email_enabled: true, email_provider: "resend", email_to: ["me@example.org"], email_from: "bot@example.com" };

async function setup() {
  const app = await testApp({ RESEND_API_KEY: RESEND_KEY });
  const box = await app.makeInbox("Support");
  const addPush = (extra: object = {}) => app.call("POST", `/api/inboxes/${box.id}/destinations`, { session: true, body: { type: "ntfy", config: { topic: TOPIC }, ...extra } });
  const detail = async () => (await app.call("GET", `/api/inboxes/${box.id}`, { session: true })).json;
  return { ...app, box, addPush, detail };
}

describe("email copies", () => {
  it("emails each new message, with reply-to and a link to it", async () => {
    const { box, patch, post, settle, detail } = await setup();
    expect((await patch(box, EMAIL_ON)).status).toBe(200);
    const r = await post(box, { subject: "Refund please", email: "ada@example.net", message: "<script>x</script>" });
    await settle();
    expect(emails()).toHaveLength(1);
    const mail = emails()[0].body;
    expect(mail).toMatchObject({ to: ["me@example.org"], subject: "[Support] Refund please", reply_to: "ada@example.net", from: "Support <bot@example.com>" });
    expect(mail.html).toContain(`https://mail.test/inboxes/${box.id}?m=${r.json.id}`);
    expect(mail.html).not.toContain("<script>");
    expect((await detail()).inbox.email_last_status).toBe("ok");
  });

  it("follows the rules, records a failure without failing the sender, and sends a test", async () => {
    const { box, patch, post, settle, detail, call } = await setup();
    await patch(box, { ...EMAIL_ON, email_rules: [{ field: "level", op: "is", value: "error" }] });
    await post(box, { level: "info" });
    await settle();
    expect(emails()).toHaveLength(0);

    fail = true;
    expect((await post(box, { level: "error" })).status).toBe(201);
    await settle();
    expect((await detail()).inbox).toMatchObject({ email_last_status: "failed", email_last_error: expect.stringContaining("not verified") });

    fail = false;
    expect((await call("POST", `/api/inboxes/${box.id}/email/test`, { session: true })).status).toBe(200);
    expect(emails().at(-1)!.body.subject).toBe("[Test] [Support] Test message");
    expect((await detail()).inbox.email_last_status).toBe("ok");
  });

  it("checks the settings", async () => {
    const { box, patch } = await setup();
    expect((await patch(box, { ...EMAIL_ON, email_to: [] })).json.error.field).toBe("email_to");
    expect((await patch(box, { ...EMAIL_ON, email_to: ["nope"] })).json.error.field).toBe("email_to");
    expect((await patch(box, { ...EMAIL_ON, email_from: "" })).json.error.field).toBe("email_from");
    expect((await patch(box, { ...EMAIL_ON, email_provider: "cloudflare" })).json.error.code).toBe("forwarding_needs_cloudflare");
  });
});

describe("chat and push alerts", () => {
  it("adds, pushes, tests, switches off and removes a destination without ever showing its secret", async () => {
    const { box, addPush, post, settle, detail, call } = await setup();
    const added = await addPush({ rules: [{ field: "level", op: "is", value: "error" }] });
    expect(added.status).toBe(201);
    expect(added.text).not.toContain(TOPIC);
    const did = added.json.destination.id as string;

    await post(box, { level: "info" });
    await post(box, { level: "error", message: "disk full" });
    await settle();
    expect(pushes()).toHaveLength(1);
    expect(pushes()[0].body).toMatchObject({ topic: TOPIC, message: expect.stringContaining("disk full") });

    expect((await call("POST", `/api/inboxes/${box.id}/destinations/${did}/test`, { session: true })).status).toBe(200);
    expect(pushes()).toHaveLength(2);

    expect((await call("PATCH", `/api/inboxes/${box.id}/destinations/${did}`, { session: true, body: { enabled: false } })).json.destination.enabled).toBe(false);
    await post(box, { level: "error" });
    await settle();
    expect(pushes()).toHaveLength(2);

    expect((await detail()).destinations).toHaveLength(1);
    expect((await call("DELETE", `/api/inboxes/${box.id}/destinations/${did}`, { session: true })).status).toBe(200);
    expect((await detail()).destinations).toHaveLength(0);
  });

  it("allows five per inbox, needs a signed-in person, and goes with the inbox", async () => {
    const { box, addPush, call, raw } = await setup();
    for (let i = 0; i < 5; i++) expect((await addPush()).status).toBe(201);
    expect((await addPush()).json.error.code).toBe("too_many_destinations");
    expect((await call("POST", `/api/inboxes/${box.id}/destinations`, { key: box.agent, body: { type: "ntfy", config: { topic: "t" } } })).status).toBe(401);
    await call("DELETE", `/api/inboxes/${box.id}`, { session: true });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM destinations").get()).toMatchObject({ n: 0 });
  });

  it("sends nothing for a post that was refused or trapped", async () => {
    const { box, addPush, post, patch, settle } = await setup();
    await addPush();
    await patch(box, { ...EMAIL_ON, filters: { requiredFields: ["name"] } });
    await post(box, { other: 1 });
    await post(box, { name: "x", _gotcha: "bot" });
    await post(box, { name: "x" }, { key: "wrong" });
    await settle();
    expect(sent).toHaveLength(0);
  });
});

describe("accounts on a shared instance", () => {
  it("lets a member set up chat alerts for their own inbox, but not email, and keeps them out of others", async () => {
    const app = await testApp({ APP_MODE: "cloud", RESEND_API_KEY: RESEND_KEY });
    const owners = await app.makeInbox("Owners");
    const invite = await app.call("POST", "/api/auth/invites", { session: true, body: { email: "m@example.com" } });
    const token = new URL(invite.json.url).hash.slice(1);
    const joined = await app.call("POST", "/api/auth/register", { body: { invite: token, email: "m@example.com", password: "another long password" } });
    const cookie = joined.headers.get("Set-Cookie")!.split(";")[0];

    const made = await app.call("POST", "/api/inboxes", { cookie, body: { name: "Mine" } });
    const mine = { id: made.json.inbox.id, slug: made.json.inbox.slug, ingest: made.json.ingest_key, agent: made.json.agent_key };
    const email = await app.patch(mine, EMAIL_ON, { cookie });
    expect(email.status).toBe(403);
    expect(email.json.error.code).toBe("owner_only");
    expect((await app.call("POST", `/api/inboxes/${mine.id}/email/test`, { cookie })).status).toBe(403);
    expect((await app.patch(mine, { daily_limit: 5, retention_days: 7 }, { cookie })).status).toBe(200);
    expect((await app.call("POST", `/api/inboxes/${mine.id}/destinations`, { cookie, body: { type: "ntfy", config: { topic: "t" } } })).status).toBe(201);

    for (const [method, path] of [["GET", ""], ["PATCH", ""], ["GET", "/export"], ["POST", "/destinations"]] as const) {
      const r = await app.call(method, `/api/inboxes/${owners.id}${path}`, { cookie, ...(method === "GET" ? {} : { body: {} }) });
      expect(r.status, `${method} ${path}`).toBe(404);
    }
  });
});
