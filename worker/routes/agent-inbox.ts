import { Hono, type Context } from "hono";
import type { Env } from "../env";
import { currentSession, isCrossOriginWrite, requireAdmin } from "../auth";
import { randomToken, sha256Hex } from "../crypto";
import { maybeRunMaintenance } from "../maintenance";
import { MAX_BODY_BYTES, PayloadError, cleanLine, readCapped } from "../payload";
import { hit } from "../ratelimit";
import { adminUserId } from "../users";

/**
 * The agent inbox: anything POSTs a message, agents claim it, work on it, then ack or nack it.
 *
 *   POST  /api/inboxes                      create (admin)
 *   GET   /api/inboxes                      list (admin)
 *   POST  /api/inboxes/:inboxId/messages    ingest (ingest or agent key)
 *   GET   /api/inboxes/:inboxId/messages    list ?status=&limit=   (agent key or admin)
 *   POST  /api/inboxes/:inboxId/claim       take the oldest available message
 *   GET   /api/messages/:id                 one message with its replies
 *   POST  /api/messages/:id/ack | /nack | /replies
 *   PATCH /api/messages/:id                 set the status by hand (admin)
 *
 * Each inbox has two keys, stored as SHA-256 hashes. The **ingest key** can only post, so it is the one that may sit in a
 * URL or a public HTML form (`?key=`). The **agent key** reads and works the queue and is only accepted in a header.
 */
export const inboxRoutes = new Hono<{ Bindings: Env }>();
export const messageRoutes = new Hono<{ Bindings: Env }>();
export const authRoutes = new Hono<{ Bindings: Env }>();

type Ctx = Context<{ Bindings: Env }>;

const STATUSES = ["unread", "claimed", "done", "failed"] as const;
type Status = (typeof STATUSES)[number];
type ContentType = "json" | "markdown" | "form" | "text";

const INGEST_PER_MINUTE = 60;
const MAX_LEASE_SECONDS = 86400;
const MAX_NOTE = 10_000;
const MAX_REPLY = 20_000;

interface InboxRow {
  id: string;
  user_id: string;
  slug: string;
  name: string;
  description: string | null;
  ingest_key_hash: string;
  agent_key_hash: string;
  default_lease_seconds: number;
  created_at: number;
}

interface MessageRow {
  id: string;
  inbox_id: string;
  source: string | null;
  title: string | null;
  content_type: ContentType;
  payload: string;
  status: Status;
  claimed_by: string | null;
  claim_expires_at: number | null;
  attempts: number;
  result: string | null;
  created_at: number;
  updated_at: number;
}

function err(c: Ctx, status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 501, code: string, message: string, field?: string) {
  return c.json({ ok: false, error: { code, message, field } }, status);
}

const newId = (prefix: "inb" | "msg" | "rep") => `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;

const publicInbox = ({ id, slug, name, description, default_lease_seconds, created_at }: InboxRow) => ({
  id, slug, name, description, default_lease_seconds, created_at,
});

const getInbox = (env: Env, id: string) => env.DB.prepare("SELECT * FROM inboxes WHERE id = ?").bind(id).first<InboxRow>();

const repliesOf = async (env: Env, messageId: string) =>
  (await env.DB.prepare("SELECT * FROM message_replies WHERE message_id = ? ORDER BY created_at, rowid").bind(messageId).all()).results;

const headerKey = (c: Ctx) => /^Bearer\s+(\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1] ?? c.req.header("X-API-Key");

/**
 * Who may read and work this inbox: the holder of its agent key, or the signed-in user who owns it. A key that was sent
 * is the only thing checked: a wrong one never falls back to the session cookie.
 */
async function authorize(c: Ctx, inbox: InboxRow): Promise<{ sender: "agent" | "human" } | Response> {
  const key = headerKey(c);
  if (key) {
    const hash = await sha256Hex(key);
    if (hash === inbox.agent_key_hash) return { sender: "agent" };
    if (hash === inbox.ingest_key_hash) return err(c, 403, "wrong_key_scope", "This is an ingest key. Use the inbox's agent key.");
    return err(c, 401, "invalid_api_key", "Invalid API key");
  }
  if (!(await currentSession(c)).authenticated) return err(c, 401, "unauthenticated", "Send the agent key as 'Authorization: Bearer <key>', or sign in.");
  if (isCrossOriginWrite(c)) return err(c, 403, "bad_origin", "Cross-origin request blocked");
  if (inbox.user_id !== (await adminUserId(c.env))) return err(c, 404, "not_found", "Inbox not found");
  return { sender: "human" };
}

/** Loads a message and checks the caller may work its inbox. */
async function authorizeMessage(c: Ctx): Promise<{ message: MessageRow; sender: "agent" | "human" } | Response> {
  const message = await c.env.DB.prepare("SELECT * FROM inbox_messages WHERE id = ?").bind(c.req.param("id")).first<MessageRow>();
  const inbox = message && (await getInbox(c.env, message.inbox_id));
  if (!message || !inbox) return err(c, 404, "not_found", "Message not found");
  const auth = await authorize(c, inbox);
  return auth instanceof Response ? auth : { message, sender: auth.sender };
}

/** A JSON object body. Empty means `{}`; anything unparseable is refused, so a typo can't silently drop `worker_id`. */
async function jsonBody(c: Ctx): Promise<Record<string, unknown> | Response> {
  let text: string;
  try {
    text = new TextDecoder().decode(await readCapped(c.req.raw, MAX_BODY_BYTES)).trim();
  } catch (e) {
    if (e instanceof PayloadError) return err(c, 413, e.code, e.message);
    throw e;
  }
  if (!text) return {};
  try {
    const data = JSON.parse(text) as unknown;
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  return err(c, 400, "invalid_json", "Body must be a JSON object");
}

/** An optional string field: undefined when absent, a Response when it isn't usable. */
function optionalText(c: Ctx, body: Record<string, unknown>, field: string, max: number): string | undefined | Response {
  const v = body[field];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !v.trim() || v.length > max) return err(c, 400, "validation", `${field} must be text of at most ${max} characters`, field);
  return v.trim();
}

// ---- auth ----------------------------------------------------------------------------------

authRoutes.post("/register", (c) =>
  c.env.APP_MODE === "cloud"
    ? err(c, 501, "not_implemented", "Cloud mode isn't built yet.")
    : err(c, 403, "registration_closed", "Registration is closed on a self-hosted instance."),
);

// ---- inboxes -------------------------------------------------------------------------------

inboxRoutes.post("/", requireAdmin, async (c) => {
  const body = await jsonBody(c);
  if (body instanceof Response) return body;
  const name = typeof body.name === "string" ? cleanLine(body.name, 80) : "";
  if (!name) return err(c, 400, "validation", "name is required", "name");
  const slug = body.slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) {
    return err(c, 400, "validation", "slug must be lowercase letters, numbers and hyphens (at most 64)", "slug");
  }
  const description = typeof body.description === "string" ? cleanLine(body.description, 300) || null : null;
  const lease = body.default_lease_seconds ?? 300;
  if (typeof lease !== "number" || !Number.isInteger(lease) || lease < 1 || lease > MAX_LEASE_SECONDS) {
    return err(c, 400, "validation", `default_lease_seconds must be a whole number from 1 to ${MAX_LEASE_SECONDS}`, "default_lease_seconds");
  }
  const ingest_key = `cmfr_${randomToken(32)}`;
  const agent_key = `cmfr_${randomToken(32)}`;
  const row: InboxRow = {
    id: newId("inb"), user_id: await adminUserId(c.env), slug, name, description,
    ingest_key_hash: await sha256Hex(ingest_key), agent_key_hash: await sha256Hex(agent_key),
    default_lease_seconds: lease, created_at: Date.now(),
  };
  const res = await c.env.DB.prepare(
    `INSERT INTO inboxes (id, user_id, slug, name, description, ingest_key_hash, agent_key_hash, default_lease_seconds, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, slug) DO NOTHING`,
  )
    .bind(row.id, row.user_id, row.slug, row.name, row.description, row.ingest_key_hash, row.agent_key_hash, row.default_lease_seconds, row.created_at)
    .run();
  if (!res.meta.changes) return err(c, 409, "slug_taken", `You already have an inbox with the slug "${slug}"`, "slug");
  // The only time the keys are ever shown.
  return c.json({ ok: true, inbox: publicInbox(row), ingest_key, agent_key }, 201);
});

inboxRoutes.get("/", requireAdmin, async (c) => {
  const rows = (
    await c.env.DB.prepare(
      `SELECT i.*, (SELECT COUNT(*) FROM inbox_messages m WHERE m.inbox_id = i.id AND m.status = 'unread') AS unread_count
       FROM inboxes i WHERE i.user_id = ? ORDER BY i.created_at`,
    )
      .bind(await adminUserId(c.env))
      .all<InboxRow & { unread_count: number }>()
  ).results;
  return c.json({ ok: true, inboxes: rows.map((r) => ({ ...publicInbox(r), unread_count: r.unread_count })) });
});

// ---- ingest --------------------------------------------------------------------------------

const CONTENT_TYPES: Record<string, ContentType> = {
  "application/json": "json",
  "application/x-www-form-urlencoded": "form",
  "text/markdown": "markdown",
  "text/plain": "text",
};

function formToJson(body: string): string {
  const fields = new Map<string, string | string[]>();
  for (const [k, v] of new URLSearchParams(body)) {
    const prev = fields.get(k);
    fields.set(k, prev === undefined ? v : [...(Array.isArray(prev) ? prev : [prev]), v]);
  }
  return JSON.stringify(Object.fromEntries(fields));
}

/** A short summary for lists: a Markdown heading or first line, or the JSON / form `title`, `subject` or `event`. */
function deriveTitle(type: ContentType, payload: string): string {
  let found = "";
  if (type === "json" || type === "form") {
    const data = JSON.parse(payload) as unknown;
    if (data && typeof data === "object") {
      const record = data as Record<string, unknown>;
      found = ["title", "subject", "event"].map((k) => record[k]).find((v): v is string => typeof v === "string" && !!v.trim()) ?? "";
    }
  } else {
    const lines = payload.split("\n").map((l) => l.trim()).filter(Boolean);
    const heading = type === "markdown" ? lines.find((l) => /^#{1,6}\s/.test(l)) : undefined;
    found = (heading ?? lines[0] ?? "").replace(/^#{1,6}\s+/, "");
  }
  return cleanLine(found) || "New message";
}

inboxRoutes.post("/:inboxId/messages", async (c) => {
  c.executionCtx.waitUntil(maybeRunMaintenance(c.env).catch((e) => console.error("maintenance failed", e)));
  const inbox = await getInbox(c.env, c.req.param("inboxId"));
  if (!inbox) return err(c, 404, "not_found", "Inbox not found");

  const fromHeader = headerKey(c);
  const key = fromHeader ?? c.req.query("key");
  if (!key) return err(c, 401, "missing_api_key", "Send your key as 'Authorization: Bearer <key>'");
  const hash = await sha256Hex(key);
  const scope = hash === inbox.ingest_key_hash ? "ingest" : hash === inbox.agent_key_hash ? "agent" : null;
  if (!scope) return err(c, 401, "invalid_api_key", "Invalid API key");
  if (scope === "agent" && !fromHeader) return err(c, 403, "wrong_key_scope", "Only the ingest key can be used in the address.");

  // Counted per key, so a flood on a public form can't block agents handing work to each other.
  const rl = await hit(c.env, `queue:${inbox.id}:${scope}`, 60);
  if (rl.count > INGEST_PER_MINUTE) {
    c.header("Retry-After", String(rl.resetIn));
    return err(c, 429, "rate_limited", "Too many messages, try again shortly");
  }

  const type = CONTENT_TYPES[(c.req.header("content-type") ?? "").split(";")[0].trim().toLowerCase()];
  if (!type) return err(c, 415, "unsupported_media_type", `Use ${Object.keys(CONTENT_TYPES).join(", ")}`);
  let payload: string;
  try {
    payload = new TextDecoder().decode(await readCapped(c.req.raw, MAX_BODY_BYTES));
  } catch (e) {
    if (e instanceof PayloadError) return err(c, 413, e.code, e.message);
    throw e;
  }
  if (!payload.trim()) return err(c, 400, "empty_body", "The message is empty");
  if (type === "json") {
    try {
      JSON.parse(payload);
    } catch {
      return err(c, 400, "invalid_json", "Body is not valid JSON");
    }
  } else if (type === "form") {
    payload = formToJson(payload);
  }

  const id = newId("msg");
  const title = cleanLine(c.req.header("X-Title") ?? "") || deriveTitle(type, payload);
  const source = cleanLine(c.req.header("X-Source") ?? "", 80) || null;
  const now = Date.now();
  await c.env.DB.prepare("INSERT INTO inbox_messages (id, inbox_id, source, title, content_type, payload, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, inbox.id, source, title, type, payload, now, now)
    .run();
  return c.json({ ok: true, id, title }, 201);
});

// ---- queue ---------------------------------------------------------------------------------

inboxRoutes.get("/:inboxId/messages", async (c) => {
  const inbox = await getInbox(c.env, c.req.param("inboxId"));
  if (!inbox) return err(c, 404, "not_found", "Inbox not found");
  const auth = await authorize(c, inbox);
  if (auth instanceof Response) return auth;
  const status = c.req.query("status");
  if (status && !(STATUSES as readonly string[]).includes(status)) return err(c, 400, "validation", `status must be ${STATUSES.join(", ")}`, "status");
  const limit = Math.min(100, Math.max(1, Math.floor(Number(c.req.query("limit") ?? 50)) || 50));
  const rows = await c.env.DB.prepare(`SELECT * FROM inbox_messages WHERE inbox_id = ?${status ? " AND status = ?" : ""} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
    .bind(inbox.id, ...(status ? [status] : []), limit)
    .all<MessageRow>();
  return c.json({ ok: true, messages: rows.results });
});

inboxRoutes.post("/:inboxId/claim", async (c) => {
  const inbox = await getInbox(c.env, c.req.param("inboxId"));
  if (!inbox) return err(c, 404, "not_found", "Inbox not found");
  const auth = await authorize(c, inbox);
  if (auth instanceof Response) return auth;
  const body = await jsonBody(c);
  if (body instanceof Response) return body;
  const worker = optionalText(c, body, "worker_id", 100);
  if (worker instanceof Response) return worker;
  if (!worker) return err(c, 400, "validation", "worker_id is required", "worker_id");
  const lease = body.lease_seconds ?? inbox.default_lease_seconds;
  if (typeof lease !== "number" || !Number.isInteger(lease) || lease < 1 || lease > MAX_LEASE_SECONDS) {
    return err(c, 400, "validation", `lease_seconds must be a whole number from 1 to ${MAX_LEASE_SECONDS}`, "lease_seconds");
  }

  // One statement, so it is atomic: D1 runs writes one at a time and two claimers can't get the same row.
  const now = Date.now();
  const message = await c.env.DB.prepare(
    `UPDATE inbox_messages
     SET status = 'claimed', claimed_by = ?, claim_expires_at = ?, attempts = attempts + 1, updated_at = ?
     WHERE id = (
       SELECT id FROM inbox_messages
       WHERE inbox_id = ? AND (status = 'unread' OR (status = 'claimed' AND claim_expires_at < ?))
       ORDER BY created_at, rowid
       LIMIT 1
     )
     RETURNING *`,
  )
    .bind(worker, now + lease * 1000, now, inbox.id, now)
    .first<MessageRow>();
  if (!message) return c.body(null, 204);
  return c.json({ ok: true, message: { ...message, replies: await repliesOf(c.env, message.id) } });
});

messageRoutes.get("/:id", async (c) => {
  const a = await authorizeMessage(c);
  if (a instanceof Response) return a;
  return c.json({ ok: true, message: { ...a.message, replies: await repliesOf(c.env, a.message.id) } });
});

/**
 * Ends a claim. Only a claimed message can be ended, and when `worker_id` is sent it must still hold the claim: without
 * it, a worker whose lease ran out could finish a message that someone else has since claimed.
 */
async function release(c: Ctx, id: string, status: Status, note: string | undefined, worker: string | undefined) {
  const message = await c.env.DB.prepare(
    `UPDATE inbox_messages SET status = ?, result = ?, claimed_by = NULL, claim_expires_at = NULL, updated_at = ?
     WHERE id = ? AND status = 'claimed'${worker ? " AND claimed_by = ?" : ""}
     RETURNING *`,
  )
    .bind(status, note ?? null, Date.now(), id, ...(worker ? [worker] : []))
    .first<MessageRow>();
  if (!message) return err(c, 409, "not_claimed", worker ? `This message isn't claimed by "${worker}"` : "This message isn't claimed");
  return c.json({ ok: true, message });
}

messageRoutes.post("/:id/ack", async (c) => {
  const a = await authorizeMessage(c);
  if (a instanceof Response) return a;
  const body = await jsonBody(c);
  if (body instanceof Response) return body;
  const result = optionalText(c, body, "result", MAX_NOTE);
  if (result instanceof Response) return result;
  const worker = optionalText(c, body, "worker_id", 100);
  if (worker instanceof Response) return worker;
  return release(c, a.message.id, "done", result, worker);
});

messageRoutes.post("/:id/nack", async (c) => {
  const a = await authorizeMessage(c);
  if (a instanceof Response) return a;
  const body = await jsonBody(c);
  if (body instanceof Response) return body;
  if (typeof body.requeue !== "boolean") return err(c, 400, "validation", "requeue must be true or false", "requeue");
  const reason = optionalText(c, body, "reason", MAX_NOTE);
  if (reason instanceof Response) return reason;
  const worker = optionalText(c, body, "worker_id", 100);
  if (worker instanceof Response) return worker;
  return release(c, a.message.id, body.requeue ? "unread" : "failed", reason, worker);
});

/**
 * A manual move (inbox actions, board drag and drop). Moving into `claimed` is a hold by a person with no expiry, so no
 * agent picks it up; moving out clears the claim.
 */
messageRoutes.patch("/:id", requireAdmin, async (c) => {
  const body = await jsonBody(c);
  if (body instanceof Response) return body;
  const status = body.status;
  if (typeof status !== "string" || !(STATUSES as readonly string[]).includes(status)) {
    return err(c, 400, "validation", `status must be ${STATUSES.join(", ")}`, "status");
  }
  const message = await c.env.DB.prepare(
    `UPDATE inbox_messages SET
       claimed_by = CASE WHEN ? <> 'claimed' THEN NULL WHEN status = 'claimed' THEN claimed_by ELSE 'human' END,
       claim_expires_at = CASE WHEN ? = 'claimed' AND status = 'claimed' THEN claim_expires_at END,
       status = ?,
       updated_at = ?
     WHERE id = ? AND inbox_id IN (SELECT id FROM inboxes WHERE user_id = ?)
     RETURNING *`,
  )
    .bind(status, status, status, Date.now(), c.req.param("id"), await adminUserId(c.env))
    .first<MessageRow>();
  if (!message) return err(c, 404, "not_found", "Message not found");
  return c.json({ ok: true, message });
});

// ---- replies -------------------------------------------------------------------------------

messageRoutes.post("/:id/replies", async (c) => {
  const a = await authorizeMessage(c);
  if (a instanceof Response) return a;
  const body = await jsonBody(c);
  if (body instanceof Response) return body;
  const text = optionalText(c, body, "body", MAX_REPLY);
  if (text instanceof Response) return text;
  if (!text) return err(c, 400, "validation", "body is required", "body");
  const name = optionalText(c, body, "sender_name", 100);
  if (name instanceof Response) return name;
  if (!name) return err(c, 400, "validation", "sender_name is required", "sender_name");
  if (body.reopen !== undefined && typeof body.reopen !== "boolean") return err(c, 400, "validation", "reopen must be true or false", "reopen");

  // Who sent it comes from how they signed in, not from the request: a key is an agent, a session is a person.
  const reply = { id: newId("rep"), message_id: a.message.id, sender_type: a.sender, sender_name: cleanLine(name, 100), body: text, created_at: Date.now() };
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO message_replies (id, message_id, sender_type, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(reply.id, reply.message_id, reply.sender_type, reply.sender_name, reply.body, reply.created_at),
    // Reopening only revives finished work: a message someone is holding stays with them.
    c.env.DB.prepare(
      `UPDATE inbox_messages SET updated_at = ?${body.reopen ? ", status = CASE WHEN status IN ('done','failed') THEN 'unread' ELSE status END" : ""} WHERE id = ?`,
    ).bind(reply.created_at, reply.message_id),
  ]);
  const after = await c.env.DB.prepare("SELECT status FROM inbox_messages WHERE id = ?").bind(a.message.id).first<{ status: Status }>();
  return c.json({ ok: true, reply, status: after?.status }, 201);
});
