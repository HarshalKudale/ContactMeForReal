import { expect, type APIRequestContext, type Page } from "@playwright/test";

const SHOTS = process.env.SHOTS ?? "test-results/shots";
export const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });

/** Fails the test on any script error, console error or blocked-by-CSP message. */
export function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${m.text()} ${m.location().url}`); });
  page.on("dialog", (d) => { problems.push(`dialog opened: ${d.message()}`); void d.dismiss(); });
  return problems;
}

export const EMAIL = "owner@example.com";
export const PASSWORD = "e2e local password";
export const CLOUD_URL = "http://localhost:8797";
export const SINK = "http://127.0.0.1:8798";

/** Signs the context in as the owner, creating that account first if nobody has. */
export async function signIn(request: APIRequestContext) {
  const data = { email: EMAIL, password: PASSWORD };
  const setup = await request.post("/api/auth/setup", { data });
  if (setup.ok()) return;
  expect((await request.post("/api/auth/login", { data })).ok()).toBe(true);
}

/** Through the account menu at the foot of the sidebar. */
export async function logOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
}

export interface Box { id: string; slug: string; ingest: string; agent: string }

export async function makeInbox(request: APIRequestContext, name: string): Promise<Box> {
  const res = await request.post("/api/inboxes", { data: { name } });
  expect(res.status()).toBe(201);
  const body = await res.json();
  return { id: body.inbox.id, slug: body.inbox.slug, ingest: body.ingest_key, agent: body.agent_key };
}

export interface Hit { url: string; headers: Record<string, string>; body: string }
export const sinkHits = async (request: APIRequestContext) => (await (await request.get(`${SINK}/_requests`)).json()) as Hit[];

export const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

export async function send(request: APIRequestContext, box: Box, body: string | object, type = "application/json") {
  const res = await request.post(`/api/inboxes/${box.id}/messages`, {
    headers: { ...bearer(box.ingest), "Content-Type": type },
    data: typeof body === "string" ? Buffer.from(body) : body,
  });
  expect(res.status()).toBe(201);
  return (await res.json()).id as string;
}
