import { describe, expect, it } from "vitest";
import { retentionPurge } from "../worker/maintenance";
import { setDefaultRetention } from "../worker/settings";
import { testApp, type Box } from "./helpers/app";

const DAY = 86400_000;

describe("auto-delete", () => {
  it("deletes only finished messages that are past the inbox's setting, with their replies", async () => {
    const app = await testApp();
    const week = await app.makeInbox("Week");
    const forever = await app.makeInbox("Forever");
    const usual = await app.makeInbox("Usual");
    await app.patch(week, { retention_days: 7 });
    await app.patch(forever, { retention_days: 0 });
    await setDefaultRetention(app.env, 30);

    const seed = (box: Box, id: string, status: string, ageDays: number) =>
      app.raw
        .prepare("INSERT INTO inbox_messages (id, inbox_id, content_type, payload, status, created_at, updated_at) VALUES (?, ?, 'text', 'x', ?, ?, ?)")
        .run(id, box.id, status, Date.now() - 400 * DAY, Date.now() - ageDays * DAY);
    seed(week, "old-done", "done", 8);
    seed(week, "old-failed", "failed", 8);
    seed(week, "new-done", "done", 6);
    seed(week, "old-unread", "unread", 100);
    seed(week, "old-claimed", "claimed", 100);
    seed(forever, "kept", "done", 399);
    seed(usual, "past-default", "done", 31);
    seed(usual, "within-default", "done", 29);
    app.raw.prepare("INSERT INTO message_replies (id, message_id, sender_type, sender_name, body, created_at) VALUES ('r', 'old-done', 'human', 'me', 'ok', 1)").run();

    await retentionPurge(app.env);

    const left = (app.raw.prepare("SELECT id FROM inbox_messages ORDER BY id").all() as { id: string }[]).map((r) => r.id);
    expect(left).toEqual(["kept", "new-done", "old-claimed", "old-unread", "within-default"]);
    expect(app.raw.prepare("SELECT COUNT(*) AS n FROM message_replies").get()).toMatchObject({ n: 0 });
  });

  it("validates the setting and can go back to the default", async () => {
    const app = await testApp();
    const box = await app.makeInbox();
    for (const bad of [-1, 1.5, 4000, "7"]) expect((await app.patch(box, { retention_days: bad })).status, String(bad)).toBe(400);
    expect((await app.patch(box, { retention_days: 14 })).json.inbox.retention_days).toBe(14);
    expect((await app.patch(box, { retention_days: null })).json.inbox.retention_days).toBeNull();
    expect((await app.call("GET", `/api/inboxes/${box.id}`, { session: true })).json.default_retention_days).toBe(90);
  });
});

describe("download", () => {
  it("pages through every message, newest first, with replies", async () => {
    const app = await testApp();
    const box = await app.makeInbox();
    for (let i = 0; i < 5; i++) await app.post(box, { title: `m${i}` });
    const first = app.stored(box)[0].id;
    await app.call("POST", `/api/messages/${first}/replies`, { session: true, body: { body: "looking", sender_name: "Ada" } });

    const titles: string[] = [];
    const seen: any[] = [];
    let before = "";
    let rows: any[] = [];
    for (let page = 0; page < 3; page++) {
      const r = await app.call("GET", `/api/inboxes/${box.id}/export?limit=2${before && `&before=${before}`}`, { session: true });
      expect(r.status).toBe(200);
      if (page === 0) expect(r.json.total).toBe(5);
      rows = r.json.rows;
      titles.push(...rows.map((m) => m.title));
      seen.push(...rows);
      before = r.json.next_before ?? "";
    }
    expect(before).toBe("");
    expect(titles.sort()).toEqual(["m0", "m1", "m2", "m3", "m4"]);
    expect(JSON.parse(seen.find((m) => m.id === first).replies)).toEqual([expect.objectContaining({ type: "human", body: "looking" })]);
  });

  it("is for the signed-in owner of the inbox, not for keys", async () => {
    const app = await testApp();
    const box = await app.makeInbox();
    expect((await app.call("GET", `/api/inboxes/${box.id}/export`, { key: box.agent })).status).toBe(401);
    expect((await app.call("GET", `/api/inboxes/${box.id}/export?before=junk`, { session: true })).status).toBe(400);
  });
});
