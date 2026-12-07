import { expect, type APIRequestContext } from "@playwright/test";

export const PASSWORD = "e2e local password";

/** Signs the context in, claiming the fresh instance first if nobody has. */
export async function signIn(request: APIRequestContext) {
  const setup = await request.post("/api/admin/setup", { data: { password: PASSWORD } });
  if (setup.ok()) return;
  expect((await request.post("/api/admin/login", { data: { password: PASSWORD } })).ok()).toBe(true);
}

export interface Box { id: string; slug: string; ingest: string; agent: string }

export async function makeInbox(request: APIRequestContext, name: string): Promise<Box> {
  const res = await request.post("/api/inboxes", { data: { name } });
  expect(res.status()).toBe(201);
  const body = await res.json();
  return { id: body.inbox.id, slug: body.inbox.slug, ingest: body.ingest_key, agent: body.agent_key };
}

export const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

export async function send(request: APIRequestContext, box: Box, body: string | object, type = "application/json") {
  const res = await request.post(`/api/inboxes/${box.id}/messages`, {
    headers: { ...bearer(box.ingest), "Content-Type": type },
    data: typeof body === "string" ? Buffer.from(body) : body,
  });
  expect(res.status()).toBe(201);
  return (await res.json()).id as string;
}
