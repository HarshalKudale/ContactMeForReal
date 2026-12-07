import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { bearer, makeInbox, send, signIn, sinkHits } from "./helpers";

test("queue: ingest three formats, claim under contention, ack and nack", async ({ request }) => {
  await signIn(request);
  const box = await makeInbox(request, `queue ${Date.now()}`);
  await send(request, box, { event: "build.failed" });
  await send(request, box, "subject=Hello&message=Hi", "application/x-www-form-urlencoded");
  await send(request, box, "# Nightly report\n\nok", "text/markdown");

  const claim = (worker: string) => request.post(`/api/inboxes/${box.id}/claim`, { headers: bearer(box.agent), data: { worker_id: worker } });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => claim(`w${i}`)));
  const won = await Promise.all(results.filter((r) => r.status() === 200).map(async (r) => (await r.json()).message));
  expect(results.filter((r) => r.status() === 204)).toHaveLength(5);
  expect(new Set(won.map((m) => m.id)).size).toBe(3);

  const act = (m: { id: string; claimed_by: string }, verb: string, data: object) =>
    request.post(`/api/messages/${m.id}/${verb}`, { headers: bearer(box.agent), data: { worker_id: m.claimed_by, ...data } });
  expect((await (await act(won[0], "ack", { result: "ok" })).json()).message.status).toBe("done");
  expect((await (await act(won[1], "nack", { requeue: true })).json()).message.status).toBe("unread");
  expect((await (await act(won[2], "nack", { requeue: false })).json()).message.status).toBe("failed");
});

test("webhooks: the real Worker delivers a signed message.created and message.replied", async ({ request }) => {
  await signIn(request);
  const box = await makeInbox(request, `hooks ${Date.now()}`);
  const path = `/hook/${box.id}`;
  const set = await request.patch(`/api/inboxes/${box.id}`, {
    data: { forward_url: `https://hooks.example.com${path}`, forward_events: ["message.created", "message.replied"], generate_forward_secret: true },
  });
  const secret = (await set.json()).forward_secret as string;

  const id = await send(request, box, { title: "Ping" });
  await request.post(`/api/messages/${id}/replies`, { headers: bearer(box.agent), data: { body: "pong", sender_name: "bot" } });

  const received = async () => (await sinkHits(request)).filter((r) => r.url === path);
  await expect.poll(async () => (await received()).length).toBe(2);
  const hits = await received();
  for (const hit of hits) {
    const expected = createHmac("sha256", secret).update(`${hit.headers["x-inbox-timestamp"]}.${hit.body}`).digest("hex");
    expect(hit.headers["x-inbox-signature"]).toBe(`sha256=${expected}`);
  }
  expect(hits.map((h) => JSON.parse(h.body).event).sort()).toEqual(["message.created", "message.replied"]);

  await expect.poll(async () => (await (await request.get(`/api/inboxes/${box.id}`)).json()).inbox.forward_last_status).toBe("ok");
});

test("a removed address fails clearly instead of answering with the dashboard", async ({ request }) => {
  const res = await request.post("/v1/send/anything", { data: { message: "hi" } });
  expect(res.status()).toBe(404);
  expect((await res.json()).ok).toBe(false);
});
