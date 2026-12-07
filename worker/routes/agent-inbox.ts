import { Hono, type Context } from "hono";
import type { Env } from "../env";
import { FORWARD_EVENTS, eventsOf, parseForwardUrl, sealForwardSecret } from "../agent-forward";
import { currentSession, isCrossOriginWrite, requireAdmin } from "../auth";
import { randomToken, sha256Hex } from "../crypto";
import { maybeRunMaintenance } from "../maintenance";
import { MAX_BODY_BYTES, PayloadError, cleanLine, readCapped } from "../payload";
import {
  QueueError, ack, addReply, claimNext, createMessage, getInbox, getMessage, listMessages, nack, newId, optionalText, parseLease,
  setStatus, withReplies, type ContentType, type InboxRow, type MessageRow, type SenderType,
} from "../queue";
import { hit } from "../ratelimit";
import { adminUserId } from "../users";
import { page } from "./ingest";

/**
 * The agent inbox over REST: anything POSTs a message, agents claim it, work on it, then ack or nack it.
 *
 *   POST   /api/inboxes                          create (admin)
 *   GET    /api/inboxes                          list with counts (admin)
 *   GET    /api/inboxes/:inboxId                 one inbox and its settings (admin)
 *   PATCH  /api/inboxes/:inboxId                 rename, lease, webhook forwarding (admin)
 *   DELETE /api/inboxes/:inboxId                 delete it and everything in it (admin)
 *   POST   /api/inboxes/:inboxId/rotate-key      replace the ingest or agent key (admin)
 *   POST   /api/inboxes/:inboxId/messages        ingest (ingest or agent key)
 *   GET    /api/inboxes/:inboxId/messages        list ?status=&limit=   (agent key or admin)
 *   POST   /api/inboxes/:inboxId/claim           take the oldest available message
 *   GET    /api/messages/:id                     one message with its replies
 *   POST   /api/messages/:id/ack | /nack | /replies
 *   PATCH  /api/messages/:id                     set the status by hand (admin)
 *
 * Each inbox has two keys, stored as SHA-256 hashes. The **ingest key** can only post, so it is the one that may sit in a
 * URL or a public HTML form (`?key=`). The **agent key** reads and works the queue and is only accepted in a header.
 */
export const inboxRoutes = new Hono<{ Bindings: Env }>();
export const messageRoutes = new Hono<{ Bindings: Env }>();
export const authRoutes = new Hono<{ Bindings: Env }>();

type Ctx = Context<{ Bindings: Env }>;

const INGEST_PER_MINUTE = 60;

const deferOf = (c: Ctx) => (work: Promise<unknown>) => c.executionCtx.waitUntil(work);

const newKey = () => `cmfr_${randomToken(32)}`;

function publicInbox(r: InboxRow) {
  return {
    id: r.id, slug: r.slug, name: r.name, description: r.description, default_lease_seconds: r.default_lease_seconds, created_at: r.created_at,
    forward_url: r.forward_url,
    forward_events: eventsOf(r.forward_events),
    forward_secret_set: !!r.forward_secret,
    forward_last_status: r.forward_last_status ?? null,
    forward_last_error: r.forward_last_error ?? null,
    forward_last_at: r.forward_last_at ?? null,
  };
}

const headerKey = (c: Ctx) => /^Bearer\s+(\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1] ?? c.req.header("X-API-Key");

/**
 * Who may read and work this inbox: the holder of its agent key, or the signed-in user who owns it. A key that was sent
 * is the only thing checked: a wrong one never falls back to the session cookie.
 */
async function authorize(c: Ctx, inbox: InboxRow): Promise<SenderType> {
  const key = headerKey(c);
  if (key) {
    const hash = await sha256Hex(key);
    if (hash === inbox.agent_key_hash) return "agent";
    if (hash === inbox.ingest_key_hash) throw new QueueError(403, "wrong_key_scope", "This is an ingest key. Use the inbox's agent key.");
    throw new QueueError(401, "invalid_api_key", "Invalid API key");
  }
  if (!(await currentSession(c)).authenticated) throw new QueueError(401, "unauthenticated", "Send the agent key as 'Authorization: Bearer <key>', or sign in.");
  if (isCrossOriginWrite(c)) throw new QueueError(403, "bad_origin", "Cross-origin request blocked");
  if (inbox.user_id !== (await adminUserId(c.env))) throw new QueueError(404, "not_found", "Inbox not found");
  return "human";
}

async function openInbox(c: Ctx): Promise<{ inbox: InboxRow; sender: SenderType }> {
  const inbox = await getInbox(c.env, c.req.param("inboxId") ?? "");
  if (!inbox) throw new QueueError(404, "not_found", "Inbox not found");
  return { inbox, sender: await authorize(c, inbox) };
}

async function openMessage(c: Ctx): Promise<{ message: MessageRow; inbox: InboxRow; sender: SenderType }> {
  const message = await getMessage(c.env, c.req.param("id") ?? "");
  const inbox = message && (await getInbox(c.env, message.inbox_id));
  if (!message || !inbox) throw new QueueError(404, "not_found", "Message not found");
  return { message, inbox, sender: await authorize(c, inbox) };
}

/** An inbox the signed-in admin owns (routes behind `requireAdmin`). */
async function ownInbox(c: Ctx): Promise<InboxRow> {
  const inbox = await getInbox(c.env, c.req.param("inboxId") ?? "");
  if (!inbox || inbox.user_id !== (await adminUserId(c.env))) throw new QueueError(404, "not_found", "Inbox not found");
  return inbox;
}

async function readBody(c: Ctx): Promise<string> {
  try {
    return new TextDecoder().decode(await readCapped(c.req.raw, MAX_BODY_BYTES));
  } catch (e) {
    if (e instanceof PayloadError) throw new QueueError(413, e.code, e.message);
    throw e;
  }
}

/** A JSON object body. Empty means `{}`; anything unparseable is refused, so a typo can't silently drop `worker_id`. */
async function jsonBody(c: Ctx): Promise<Record<string, unknown>> {
  const text = (await readBody(c)).trim();
  if (!text) return {};
  try {
    const data = JSON.parse(text) as unknown;
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new QueueError(400, "invalid_json", "Body must be a JSON object");
}

// ---- auth ----------------------------------------------------------------------------------

authRoutes.post("/register", (c) => {
  if (c.env.APP_MODE === "cloud") throw new QueueError(501, "not_implemented", "Cloud mode isn't built yet.");
  throw new QueueError(403, "registration_closed", "Registration is closed on a self-hosted instance.");
});

/** The master key opens every one of the user's inboxes over MCP. One at a time; shown once. */
authRoutes.get("/master-key", requireAdmin, async (c) => {
  const row = await c.env.DB.prepare("SELECT master_key_hash FROM users WHERE id = ?").bind(await adminUserId(c.env)).first<{ master_key_hash: string | null }>();
  return c.json({ ok: true, set: !!row?.master_key_hash });
});

authRoutes.post("/master-key", requireAdmin, async (c) => {
  const key = newKey();
  await c.env.DB.prepare("UPDATE users SET master_key_hash = ? WHERE id = ?").bind(await sha256Hex(key), await adminUserId(c.env)).run();
  return c.json({ ok: true, key }, 201);
});

authRoutes.delete("/master-key", requireAdmin, async (c) => {
  await c.env.DB.prepare("UPDATE users SET master_key_hash = NULL WHERE id = ?").bind(await adminUserId(c.env)).run();
  return c.json({ ok: true });
});

// ---- inboxes -------------------------------------------------------------------------------

inboxRoutes.post("/", requireAdmin, async (c) => {
  const body = await jsonBody(c);
  const name = typeof body.name === "string" ? cleanLine(body.name, 80) : "";
  if (!name) throw new QueueError(400, "validation", "name is required", "name");
  const slug = body.slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) {
    throw new QueueError(400, "validation", "slug must be lowercase letters, numbers and hyphens (at most 64)", "slug");
  }
  const description = typeof body.description === "string" ? cleanLine(body.description, 300) || null : null;
  const lease = parseLease(body.default_lease_seconds ?? 300, "default_lease_seconds");
  const ingest_key = newKey();
  const agent_key = newKey();
  const id = newId("inb");
  const res = await c.env.DB.prepare(
    `INSERT INTO inboxes (id, user_id, slug, name, description, ingest_key_hash, agent_key_hash, default_lease_seconds, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, slug) DO NOTHING`,
  )
    .bind(id, await adminUserId(c.env), slug, name, description, await sha256Hex(ingest_key), await sha256Hex(agent_key), lease, Date.now())
    .run();
  if (!res.meta.changes) throw new QueueError(409, "slug_taken", `You already have an inbox with the slug "${slug}"`, "slug");
  // The only time the keys are ever shown.
  return c.json({ ok: true, inbox: publicInbox((await getInbox(c.env, id))!), ingest_key, agent_key }, 201);
});

inboxRoutes.get("/", requireAdmin, async (c) => {
  const rows = (
    await c.env.DB.prepare(
      `SELECT i.*, (SELECT COUNT(*) FROM inbox_messages m WHERE m.inbox_id = i.id AND m.status = 'unread') AS unread_count
       FROM inboxes i WHERE i.user_id = ? ORDER BY i.created_at, i.rowid`,
    )
      .bind(await adminUserId(c.env))
      .all<InboxRow & { unread_count: number }>()
  ).results;
  return c.json({ ok: true, inboxes: rows.map((r) => ({ ...publicInbox(r), unread_count: r.unread_count })) });
});

inboxRoutes.get("/:inboxId", requireAdmin, async (c) => {
  const inbox = await ownInbox(c);
  const counts = { unread: 0, claimed: 0, done: 0, failed: 0 };
  const rows = await c.env.DB.prepare("SELECT status, COUNT(*) AS n FROM inbox_messages WHERE inbox_id = ? GROUP BY status")
    .bind(inbox.id)
    .all<{ status: keyof typeof counts; n: number }>();
  for (const r of rows.results) counts[r.status] = r.n;
  return c.json({ ok: true, inbox: publicInbox(inbox), counts });
});

inboxRoutes.patch("/:inboxId", requireAdmin, async (c) => {
  const inbox = await ownInbox(c);
  const body = await jsonBody(c);
  const next = { ...inbox };

  if (body.name !== undefined) {
    next.name = typeof body.name === "string" ? cleanLine(body.name, 80) : "";
    if (!next.name) throw new QueueError(400, "validation", "name is required", "name");
  }
  if (body.description !== undefined) next.description = typeof body.description === "string" ? cleanLine(body.description, 300) || null : null;
  if (body.default_lease_seconds !== undefined) next.default_lease_seconds = parseLease(body.default_lease_seconds, "default_lease_seconds");

  if (body.forward_url !== undefined) {
    if (body.forward_url === null || body.forward_url === "") {
      next.forward_url = null;
    } else {
      const url = parseForwardUrl(body.forward_url);
      if (!url) throw new QueueError(400, "validation", "Use an https:// address with an ordinary public hostname (no IP address or local name).", "forward_url");
      if (new URL(url).host === new URL(c.req.url).host) throw new QueueError(400, "validation", "An inbox can't forward to this same app.", "forward_url");
      next.forward_url = url;
    }
    // A new address starts with a clean record.
    if (next.forward_url !== inbox.forward_url) Object.assign(next, { forward_last_status: null, forward_last_error: null, forward_last_at: null });
  }
  if (body.forward_events !== undefined) {
    const events = body.forward_events;
    if (!Array.isArray(events) || events.some((e) => !(FORWARD_EVENTS as readonly unknown[]).includes(e))) {
      throw new QueueError(400, "validation", `forward_events must be a list of ${FORWARD_EVENTS.join(", ")}`, "forward_events");
    }
    next.forward_events = FORWARD_EVENTS.filter((e) => events.includes(e)).join(",");
  }

  // The secret is stored encrypted (it has to be read back to sign) and is only ever shown when it was generated here.
  let generated: string | undefined;
  if (body.generate_forward_secret === true) {
    generated = `whsec_${randomToken(32)}`;
    next.forward_secret = await sealForwardSecret(c.env, inbox.id, generated);
  } else if (body.forward_secret !== undefined) {
    if (body.forward_secret === null || body.forward_secret === "") next.forward_secret = null;
    else next.forward_secret = await sealForwardSecret(c.env, inbox.id, optionalText(body.forward_secret, "forward_secret", 200)!);
  }

  await c.env.DB.prepare(
    `UPDATE inboxes SET name = ?, description = ?, default_lease_seconds = ?, forward_url = ?, forward_events = ?, forward_secret = ?,
       forward_last_status = ?, forward_last_error = ?, forward_last_at = ? WHERE id = ?`,
  )
    .bind(next.name, next.description, next.default_lease_seconds, next.forward_url, next.forward_events, next.forward_secret,
      next.forward_last_status, next.forward_last_error, next.forward_last_at, inbox.id)
    .run();
  return c.json({ ok: true, inbox: publicInbox((await getInbox(c.env, inbox.id))!), ...(generated ? { forward_secret: generated } : {}) });
});

inboxRoutes.delete("/:inboxId", requireAdmin, async (c) => {
  const inbox = await ownInbox(c);
  await c.env.DB.prepare("DELETE FROM inboxes WHERE id = ?").bind(inbox.id).run(); // messages and replies cascade
  return c.json({ ok: true });
});

/** The old key stops working at once. */
inboxRoutes.post("/:inboxId/rotate-key", requireAdmin, async (c) => {
  const inbox = await ownInbox(c);
  const which = (await jsonBody(c)).which;
  if (which !== "ingest" && which !== "agent") throw new QueueError(400, "validation", "which must be ingest or agent", "which");
  const key = newKey();
  await c.env.DB.prepare(`UPDATE inboxes SET ${which === "ingest" ? "ingest_key_hash" : "agent_key_hash"} = ? WHERE id = ?`)
    .bind(await sha256Hex(key), inbox.id)
    .run();
  return c.json({ ok: true, which, key }, 201);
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
  return fields.size ? JSON.stringify(Object.fromEntries(fields)) : "";
}

inboxRoutes.post("/:inboxId/messages", async (c) => {
  c.executionCtx.waitUntil(maybeRunMaintenance(c.env).catch((e) => console.error("maintenance failed", e)));
  const inbox = await getInbox(c.env, c.req.param("inboxId"));
  if (!inbox) throw new QueueError(404, "not_found", "Inbox not found");

  const fromHeader = headerKey(c);
  const key = fromHeader ?? c.req.query("key");
  if (!key) throw new QueueError(401, "missing_api_key", "Send your key as 'Authorization: Bearer <key>'");
  const hash = await sha256Hex(key);
  const scope = hash === inbox.ingest_key_hash ? "ingest" : hash === inbox.agent_key_hash ? "agent" : null;
  if (!scope) throw new QueueError(401, "invalid_api_key", "Invalid API key");
  if (scope === "agent" && !fromHeader) throw new QueueError(403, "wrong_key_scope", "Only the ingest key can be used in the address.");

  // Counted per key, so a flood on a public form can't block agents handing work to each other.
  const rl = await hit(c.env, `queue:${inbox.id}:${scope}`, 60);
  if (rl.count > INGEST_PER_MINUTE) {
    c.header("Retry-After", String(rl.resetIn));
    throw new QueueError(429, "rate_limited", "Too many messages, try again shortly");
  }

  const contentType = CONTENT_TYPES[(c.req.header("content-type") ?? "").split(";")[0].trim().toLowerCase()];
  if (!contentType) throw new QueueError(415, "unsupported_media_type", `Use ${Object.keys(CONTENT_TYPES).join(", ")}`);
  const body = await readBody(c);
  const message = await createMessage(c.env, deferOf(c), inbox, {
    contentType,
    payload: contentType === "form" ? formToJson(body) : body,
    title: c.req.header("X-Title"),
    source: c.req.header("X-Source"),
  });
  // A plain HTML <form> navigates to the answer, so the visitor gets a page rather than JSON.
  const accept = (c.req.header("accept") ?? "").toLowerCase();
  if (contentType === "form" && accept.includes("text/html")) return c.html(page("Thanks!", "Your message has been sent.", true), 201);
  return c.json({ ok: true, id: message.id, title: message.title }, 201);
});

// ---- queue ---------------------------------------------------------------------------------

inboxRoutes.get("/:inboxId/messages", async (c) => {
  const { inbox } = await openInbox(c);
  return c.json({ ok: true, messages: await listMessages(c.env, inbox.id, c.req.query("status"), c.req.query("limit")) });
});

inboxRoutes.post("/:inboxId/claim", async (c) => {
  const { inbox } = await openInbox(c);
  const body = await jsonBody(c);
  const message = await claimNext(c.env, inbox, body.worker_id, body.lease_seconds);
  return message ? c.json({ ok: true, message }) : c.body(null, 204);
});

messageRoutes.get("/:id", async (c) => {
  const { message } = await openMessage(c);
  return c.json({ ok: true, message: await withReplies(c.env, message) });
});

messageRoutes.post("/:id/ack", async (c) => {
  const { message } = await openMessage(c);
  return c.json({ ok: true, message: await ack(c.env, message.id, await jsonBody(c)) });
});

messageRoutes.post("/:id/nack", async (c) => {
  const { message } = await openMessage(c);
  return c.json({ ok: true, message: await nack(c.env, message.id, await jsonBody(c)) });
});

messageRoutes.patch("/:id", requireAdmin, async (c) => {
  const body = await jsonBody(c);
  const message = await setStatus(c.env, await adminUserId(c.env), c.req.param("id") ?? "", body.status);
  if (!message) throw new QueueError(404, "not_found", "Message not found");
  return c.json({ ok: true, message });
});

messageRoutes.post("/:id/replies", async (c) => {
  const { message, inbox, sender } = await openMessage(c);
  const out = await addReply(c.env, deferOf(c), inbox, message.id, sender, await jsonBody(c));
  return c.json({ ok: true, ...out }, 201);
});
