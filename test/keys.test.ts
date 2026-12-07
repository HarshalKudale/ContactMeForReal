import { describe, expect, it } from "vitest";
import { testApp } from "./helpers/app";

describe("looking up keys", () => {
  it("shows the owner both keys again, stored encrypted, and follows a replacement", async () => {
    const app = await testApp();
    const box = await app.makeInbox();
    const keys = () => app.call("GET", `/api/inboxes/${box.id}/keys`, { session: true });
    expect((await keys()).json).toMatchObject({ ingest_key: box.ingest, agent_key: box.agent });
    const row = JSON.stringify(app.raw.prepare("SELECT * FROM inboxes").get());
    expect(row).not.toContain(box.ingest);
    expect(row).not.toContain(box.agent);

    const rotated = await app.call("POST", `/api/inboxes/${box.id}/rotate-key`, { session: true, body: { which: "agent" } });
    expect((await keys()).json).toMatchObject({ ingest_key: box.ingest, agent_key: rotated.json.key });
  });

  it("is for the signed-in owner only: not for either key, and not in the ordinary inbox answers", async () => {
    const app = await testApp();
    const box = await app.makeInbox();
    for (const key of [box.ingest, box.agent]) expect((await app.call("GET", `/api/inboxes/${box.id}/keys`, { key })).status).toBe(401);
    expect((await app.call("GET", `/api/inboxes/${box.id}/keys`)).status).toBe(401);
    for (const path of ["/api/inboxes", `/api/inboxes/${box.id}`, `/api/inboxes/${box.id}/export`]) {
      const text = (await app.call("GET", path, { session: true })).text;
      expect(text).not.toContain(box.ingest);
      expect(text).not.toContain(box.agent);
      expect(text).not.toContain("sealed");
    }
  });

  it("says nothing for an inbox from before copies were kept, until the key is replaced", async () => {
    const app = await testApp();
    const box = await app.makeInbox();
    app.raw.exec("UPDATE inboxes SET ingest_key_sealed = NULL, agent_key_sealed = NULL");
    expect((await app.call("GET", `/api/inboxes/${box.id}/keys`, { session: true })).json).toMatchObject({ ingest_key: null, agent_key: null });
    expect((await app.post(box, { still: "works" })).status).toBe(201);
  });

  it("keeps the master key readable until it is revoked", async () => {
    const app = await testApp();
    const made = await app.call("POST", "/api/auth/master-key", { session: true });
    expect((await app.call("GET", "/api/auth/master-key", { session: true })).json).toMatchObject({ set: true, key: made.json.key });
    expect(JSON.stringify(app.raw.prepare("SELECT * FROM users").get())).not.toContain(made.json.key);
    await app.call("DELETE", "/api/auth/master-key", { session: true });
    expect((await app.call("GET", "/api/auth/master-key", { session: true })).json).toMatchObject({ set: false, key: null });
  });
});

describe("titles for GitHub events", () => {
  it("names them by what they are about", async () => {
    const app = await testApp();
    const box = await app.makeInbox();
    // A long issue body inside a nested object is ordinary for a webhook.
    await app.post(box, { action: "opened", issue: { number: 7, title: "Login button does nothing", body: "x".repeat(30000) }, repository: { full_name: "a/b" } });
    await app.post(box, { zen: "Keep it logically awesome.", hook_id: 1 });
    await app.post(box, { title: "Own title wins", issue: { title: "no" } });
    expect(app.stored(box).map((m) => m.title)).toEqual(["Login button does nothing (opened)", "GitHub webhook connected", "Own title wins"]);
  });
});
