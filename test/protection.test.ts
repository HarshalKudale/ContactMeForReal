import { afterEach, describe, expect, it, vi } from "vitest";
import { testApp, ORIGIN, type Box } from "./helpers/app";

const SITE = "https://shop.example";
const FORM = "application/x-www-form-urlencoded";
afterEach(() => vi.unstubAllGlobals());

async function setup(settings: object = {}) {
  const app = await testApp();
  const box = await app.makeInbox();
  expect((await app.patch(box, settings)).status).toBe(200);
  const preflight = (b: Box, origin: string) => app.call("OPTIONS", `/api/inboxes/${b.id}/messages`, { headers: { Origin: origin, "Access-Control-Request-Method": "POST" } });
  return { ...app, box, preflight };
}

describe("browser requests from your own website", () => {
  it("answers the preflight and adds CORS only for listed websites, and only on the post address", async () => {
    const { box, post, preflight, call, stored } = await setup({ allowed_origins: ["https://shop.example/", "https://*.shop.example"] });
    const ok = await preflight(box, SITE);
    expect(ok.status).toBe(204);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
    expect(ok.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
    expect((await preflight(box, "https://www.shop.example")).status).toBe(204);
    expect((await preflight(box, "https://evil.example")).headers.get("Access-Control-Allow-Origin")).toBeNull();

    const sent = await post(box, { email: "a@b.co" }, { headers: { Origin: SITE } });
    expect(sent.status).toBe(201);
    expect(sent.headers.get("Access-Control-Allow-Origin")).toBe(SITE);

    const refused = await post(box, { email: "a@b.co" }, { headers: { Origin: "https://evil.example" } });
    expect(refused.status).toBe(403);
    expect(refused.json.error.code).toBe("origin_not_allowed");
    expect(stored(box)).toHaveLength(1);

    const read = await call("GET", `/api/inboxes/${box.id}/messages`, { key: box.agent, headers: { Origin: SITE } });
    expect(read.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("leaves servers, same-origin posts and inboxes without a list alone", async () => {
    const { box, post, preflight, makeInbox } = await setup({ allowed_origins: [SITE] });
    expect((await post(box, { a: 1 })).status).toBe(201); // no Origin: a server
    expect((await post(box, { a: 2 }, { headers: { Origin: ORIGIN } })).status).toBe(201);
    const open = await makeInbox("Open");
    expect((await post(open, { a: 3 }, { headers: { Origin: "https://anywhere.example" } })).status).toBe(201);
    expect((await preflight(open, SITE)).status).toBe(403);
  });

  it("refuses an address that isn't a website", async () => {
    const { box, patch } = await setup();
    for (const bad of ["*", "null", "shop.example", "ftp://shop.example"]) {
      expect((await patch(box, { allowed_origins: [bad] })).status, bad).toBe(400);
    }
  });
});

describe("spam protection on the ingest key", () => {
  it("takes a plain HTML form (urlencoded or multipart) and answers with a page", async () => {
    const { box, call, stored } = await setup();
    const html = { Accept: "text/html" };
    const a = await call("POST", `/api/inboxes/${box.id}/messages?key=${box.ingest}`, { type: FORM, body: "name=Ada&message=Hi", headers: html });
    expect(a.status).toBe(201);
    expect(a.text).toContain("Thanks!");
    const form = new FormData();
    form.set("name", "Bob");
    form.set("cv", new File(["x"], "cv.txt"));
    const b = await call("POST", `/api/inboxes/${box.id}/messages?key=${box.ingest}`, { body: form, headers: html });
    expect(b.status).toBe(201);
    expect(stored(box).map((m) => JSON.parse(m.payload))).toEqual([{ name: "Ada", message: "Hi" }, { name: "Bob" }]);
  });

  it("silently drops a filled honeypot and never stores the trap field", async () => {
    const { box, post, stored } = await setup();
    const trapped = await post(box, { name: "bot", _gotcha: "http://spam" });
    expect(trapped.status).toBe(201);
    expect(trapped.json.ok).toBe(true);
    expect(stored(box)).toHaveLength(0);
    await post(box, { name: "Ada", _gotcha: "" });
    expect(JSON.parse(stored(box)[0].payload)).toEqual({ name: "Ada" });
  });

  it("applies the filters and stores nothing that is rejected", async () => {
    const { box, post, stored } = await setup({ filters: { requiredFields: ["email"], blockedKeywords: ["casino"], maxLinks: 1, allowedFields: ["email", "message"], stripHtml: true } });
    expect((await post(box, { message: "no email" })).json.error.code).toBe("missing_field");
    expect((await post(box, { email: "a@b.co", message: "Visit my CASINO" })).status).toBe(422);
    expect((await post(box, { email: "a@b.co", message: "http://a.com http://b.com" })).status).toBe(422);
    expect(stored(box)).toHaveLength(0);
    await post(box, { email: "a@b.co", message: "<b>hello</b>", extra: "dropped" });
    expect(JSON.parse(stored(box)[0].payload)).toEqual({ email: "a@b.co", message: "hello" });
  });

  it("trusts the agent key: no filters, no honeypot, and the payload stays exactly as sent", async () => {
    const { box, post, stored } = await setup({ filters: { requiredFields: ["email"] }, allowed_origins: [SITE] });
    const body = '{ "_gotcha": "x", "note": "<b>kept</b>" }';
    expect((await post(box, body, { key: box.agent })).status).toBe(201);
    expect(stored(box)[0].payload).toBe(body);
  });

  it("refuses a blank form but takes an empty JSON ping", async () => {
    const { box, post, stored } = await setup();
    expect((await post(box, "name=&message=", { type: FORM })).json.error.code).toBe("empty_payload");
    expect((await post(box, {})).status).toBe(201);
    expect(stored(box)).toHaveLength(1);
  });

  it("leaves an ordinary message byte for byte as sent", async () => {
    const { box, post, stored } = await setup();
    const body = '{ "event": "deploy", "html": "<b>x</b>" }';
    await post(box, body);
    await post(box, "# Report\n<details>kept</details>", { type: "text/markdown" });
    expect(stored(box).map((m) => m.payload)).toEqual([body, "# Report\n<details>kept</details>"]);
  });

  it("redirects a form only to a listed website, and never stores _redirect", async () => {
    const { box, call, stored } = await setup({ allowed_origins: [SITE] });
    const send = (to: string) => call("POST", `/api/inboxes/${box.id}/messages?key=${box.ingest}`, { type: FORM, body: `name=Ada&_redirect=${encodeURIComponent(to)}`, headers: { Accept: "text/html" } });
    const ok = await send(`${SITE}/thanks`);
    expect(ok.status).toBe(303);
    expect(ok.headers.get("Location")).toBe(`${SITE}/thanks`);
    expect((await send("https://evil.example/phish")).status).toBe(201);
    expect(stored(box).map((m) => m.payload)).toEqual(['{"name":"Ada"}', '{"name":"Ada"}']);
  });

  it("checks Turnstile when a secret is set, which is stored encrypted and never returned", async () => {
    const { box, post, stored, raw, call } = await setup({ turnstile_secret: "0x-turnstile-secret" });
    expect((raw.prepare("SELECT turnstile_secret AS s FROM inboxes").get() as { s: string }).s).not.toContain("turnstile-secret");
    const inbox = await call("GET", `/api/inboxes/${box.id}`, { session: true });
    expect(inbox.json.inbox.turnstile_set).toBe(true);
    expect(inbox.text).not.toContain("turnstile-secret");

    const seen: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const response = (init.body as URLSearchParams).get("response")!;
      seen.push(response);
      return Response.json({ success: response === "good" });
    });
    expect((await post(box, { a: 1 })).json.error.code).toBe("captcha_failed");
    expect((await post(box, { a: 1, "cf-turnstile-response": "bad" })).status).toBe(403);
    expect((await post(box, { a: 1, "cf-turnstile-response": "good" })).status).toBe(201);
    expect(seen).toEqual(["bad", "good"]);
    expect(stored(box).map((m) => m.payload)).toEqual(['{"a":1}']);
  });

  it("limits one visitor without using up the form for others, and caps a day", async () => {
    const { box, post, makeInbox, patch } = await setup();
    const from = (ip: string) => post(box, { a: 1 }, { headers: { "CF-Connecting-IP": ip } });
    for (let i = 0; i < 20; i++) expect((await from("203.0.113.1")).status).toBe(201);
    const limited = await from("203.0.113.1");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
    expect((await from("203.0.113.2")).status).toBe(201);

    const capped = await makeInbox("Capped");
    await patch(capped, { daily_limit: 2, filters: { requiredFields: ["a"] } });
    expect((await post(capped, { b: 1 })).status).toBe(422); // rejected posts don't count
    expect((await post(capped, { a: 1 })).status).toBe(201);
    expect((await post(capped, { a: 1 })).status).toBe(201);
    expect((await post(capped, { a: 1 })).json.error.code).toBe("daily_limit");
    expect((await post(capped, { a: 1 }, { key: capped.agent })).status).toBe(201);
  });
});

describe("an empty post", () => {
  it("is refused with the ingest key, so it can't slip past the captcha or the filters", async () => {
    const { box, post, stored } = await setup({ turnstile_secret: "0x-secret", filters: { requiredFields: ["email"] } });
    for (const [type, body] of [["text/plain", ""], ["text/plain", "   \n"], ["text/markdown", ""], ["application/json", ""], [FORM, ""]]) {
      expect((await post(box, body, { type })).status, `${type} ${JSON.stringify(body)}`).toBeGreaterThanOrEqual(400);
    }
    expect(stored(box)).toHaveLength(0);
  });
});
