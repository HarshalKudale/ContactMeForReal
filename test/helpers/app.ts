import { expect } from "vitest";
import worker from "../../worker/index";
import type { Env } from "../../worker/env";
import { migrate } from "../../worker/schema";
import { sqliteD1 } from "./d1";

export const ORIGIN = "https://mail.test";

export interface CallOptions { key?: string; session?: boolean; cookie?: string; body?: unknown; type?: string; headers?: Record<string, string> }
export interface Box { id: string; slug: string; ingest: string; agent: string }

/**
 * A fresh Worker with its owner signed in. Everything goes through its real `fetch`, so routing, schema setup and auth are
 * exercised too.
 */
export async function testApp(extra: Partial<Env> = {}) {
  const { d1, raw } = sqliteD1();
  const env = { DB: d1, ASSETS: {}, EMAIL: {}, ...extra } as unknown as Env;
  await migrate(d1);
  const deferred: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void deferred.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
  /** Waits for everything the Worker left running after its responses (webhooks and alerts). */
  const settle = async () => { await Promise.all(deferred.splice(0)); };
  const fetch = (path: string, init: RequestInit) => worker.fetch(new Request(ORIGIN + path, init) as never, env, ctx);

  const setup = await fetch("/api/auth/setup", { method: "POST", body: JSON.stringify({ email: "owner@example.com", password: "correct horse battery" }) });
  let cookie = (setup.headers.get("Set-Cookie") ?? "").split(";")[0];

  async function call(method: string, path: string, opts: CallOptions = {}) {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
    if (opts.session || opts.cookie) headers.Cookie = opts.cookie ?? cookie;
    // FormData sets its own header, with the boundary.
    if (opts.body !== undefined && !(opts.body instanceof FormData)) headers["Content-Type"] = opts.type ?? "application/json";
    const body = opts.body === undefined ? undefined : typeof opts.body === "string" || opts.body instanceof FormData ? (opts.body as BodyInit) : JSON.stringify(opts.body);
    const res = await fetch(path, { method, headers, body });
    const text = await res.text();
    const isJson = (res.headers.get("content-type") ?? "").includes("json");
    return { status: res.status, headers: res.headers, text, json: text && isJson ? JSON.parse(text) : null };
  }

  async function makeInbox(name = "Triage", more: object = {}): Promise<Box> {
    const r = await call("POST", "/api/inboxes", { session: true, body: { name, ...more } });
    expect(r.status).toBe(201);
    return { id: r.json.inbox.id, slug: r.json.inbox.slug, ingest: r.json.ingest_key, agent: r.json.agent_key };
  }

  const patch = (box: Box, body: object, opts: CallOptions = { session: true }) => call("PATCH", `/api/inboxes/${box.id}`, { ...opts, body });
  const post = (box: Box, body: unknown, opts: CallOptions = {}) => call("POST", `/api/inboxes/${box.id}/messages`, { key: box.ingest, ...opts, body });
  const stored = (box: Box) =>
    raw.prepare("SELECT * FROM inbox_messages WHERE inbox_id = ? ORDER BY created_at, rowid").all(box.id) as Record<string, any>[];

  return { env, raw, call, makeInbox, patch, post, stored, settle, ownerCookie: () => cookie };
}
