import { describe, expect, it } from "vitest";
import { testApp } from "./helpers/app";

describe("messages across all of your inboxes", () => {
  it("merges them newest first, a page at a time, with counts per status", async () => {
    const app = await testApp();
    const a = await app.makeInbox("A");
    const b = await app.makeInbox("B");
    for (const [box, title] of [[a, "one"], [b, "two"], [a, "three"], [b, "four"]] as const) {
      expect((await app.post(box, { title })).status).toBe(201);
    }
    const list = async (query: string) => (await app.call("GET", `/api/messages?${query}`, { session: true })).json.messages.map((m: { title: string }) => m.title);
    expect(await list("status=unread")).toEqual(["four", "three", "two", "one"]);
    expect(await list("status=unread&limit=3")).toEqual(["four", "three", "two"]);
    expect(await list("status=done")).toEqual([]);

    await app.call("POST", `/api/inboxes/${a.id}/claim`, { key: a.agent, body: { worker_id: "w" } });
    const counts = (await app.call("GET", "/api/messages/counts", { session: true })).json.counts;
    expect(counts).toEqual({ unread: 3, claimed: 1, done: 0, failed: 0 });
  });

  it("is only for the signed-in user, and only shows their own", async () => {
    const app = await testApp({ APP_MODE: "cloud" });
    const mine = await app.makeInbox("Mine");
    await app.post(mine, { title: "private" });

    const invite = await app.call("POST", "/api/auth/invites", { session: true, body: { email: "ann@example.com" } });
    const joined = await app.call("POST", "/api/auth/register", {
      body: { invite: new URL(invite.json.url).hash.slice(1), email: "ann@example.com", password: "correct horse battery" },
    });
    const ann = (joined.headers.get("Set-Cookie") ?? "").split(";")[0];
    expect((await app.call("GET", "/api/messages?status=unread", { cookie: ann })).json.messages).toEqual([]);
    expect((await app.call("GET", "/api/messages/counts", { cookie: ann })).json.counts).toEqual({ unread: 0, claimed: 0, done: 0, failed: 0 });

    for (const path of ["/api/messages?status=unread", "/api/messages/counts"]) {
      expect((await app.call("GET", path)).status).toBe(401);
      expect((await app.call("GET", path, { key: mine.agent })).status).toBe(401);
    }
  });
});
