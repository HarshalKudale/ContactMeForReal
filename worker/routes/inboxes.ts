import { Hono, type Context } from "hono";
import type { Env } from "../env";
import { emailMessage, messageUrl } from "../alerts";
import { currentUser, isCrossOriginWrite, requireOwner, requireUser } from "../auth";
import { hashVisitor, randomToken, sha256Hex } from "../crypto";
import {
  DESTINATION_TYPES, MAX_DESTINATIONS_PER_INBOX, deliverRow, noticeFrom, parseDestinationConfig, rowToDestination, sealConfig, type DestinationRow,
} from "../destinations";
import { forwardingProblem } from "../forwarding";
import { CfApiError } from "../cf-api";
import { EMAIL_KEYS, applyEmail, applyProtection, emailSettingsOf } from "../inbox-settings";
import { maybeRunMaintenance } from "../maintenance";
import { parseRules, storedRules } from "../match";
import { originAllowed, requestOrigin } from "../origins";
import { page } from "../page";
import { MAX_BODY_BYTES, PayloadError, cleanLine, readCapped } from "../payload";
import { parseList, screen, storedFilters } from "../protection";
import {
  QueueError, STATUSES, ack, addReply, cappedCount, claimNext, countAllMessages, createMessage, getInbox, getMessage, listAllMessages, listMessages, nack, newId, optionalText, parseLease,
  setStatus, withReplies, type ContentType, type InboxRow, type MessageRow, type SenderType,
} from "../queue";
import { hit } from "../ratelimit";
import { seal, unseal } from "../secret-box";
import { getDefaultRetention } from "../settings";
import { FORWARD_EVENTS, eventsOf, parseForwardUrl, sealForwardSecret } from "../webhook";

/**
 * Inboxes over REST: anything POSTs a message, agents claim it, work on it, then ack or nack it.
 *
 *   POST   /api/inboxes                          create (signed in)
 *   GET    /api/inboxes                          list with counts (signed in)
 *   GET    /api/inboxes/:inboxId                 one inbox, its settings and chat alerts (signed in)
 *   PATCH  /api/inboxes/:inboxId                 name, lease, webhook, spam protection, retention, email copies
 *   DELETE /api/inboxes/:inboxId                 delete it and everything in it (signed in)
 *   GET    /api/inboxes/:inboxId/keys            both keys (signed in)
 *   POST   /api/inboxes/:inboxId/rotate-key      replace the ingest or agent key (signed in)
 *   .../destinations[/:id[/test]]                chat and push alerts (signed in)
 *   POST   /api/inboxes/:inboxId/email/test      send a sample email copy (owner)
 *   GET    /api/inboxes/:inboxId/export          every message, a page at a time (signed in)
 *   POST   /api/inboxes/:inboxId/messages        ingest (ingest or agent key)
 *   GET    /api/inboxes/:inboxId/messages        list ?status=&limit=   (agent key or signed in)
 *   POST   /api/inboxes/:inboxId/claim           take the oldest available message
 *   GET    /api/messages                         ?status=&limit= across your inboxes (signed in)
 *   GET    /api/messages/counts                  per status, across your inboxes (signed in)
 *   GET    /api/messages/:id                     one message with its replies
 *   POST   /api/messages/:id/ack | /nack | /replies
 *   PATCH  /api/messages/:id                     set the status by hand (signed in)
 *
 * Each inbox has two keys. Requests are checked against SHA-256 hashes; an encrypted copy lets the owner see them again.
 * The **ingest key** can only post, so it is the one that may sit in a URL or a public HTML form (`?key=`). The **agent
 * key** reads and works the queue and is only accepted in a header.
 */
export const inboxRoutes = new Hono<{ Bindings: Env }>();
export const messageRoutes = new Hono<{ Bindings: Env }>();

type Ctx = Context<{ Bindings: Env }>;

const INGEST_PER_MINUTE = 60;
/** One address can use only part of the ingest key's allowance, so one bot can't lock a public form for everyone. */
const PER_VISITOR_PER_MINUTE = 20;

const deferOf = (c: Ctx) => (work: Promise<unknown>) => c.executionCtx.waitUntil(work);

const newKey = () => `cmfr_${randomToken(32)}`;

type KeyKind = "ingest" | "agent";
const sealKey = (env: Env, inboxId: string, which: KeyKind, key: string) => seal(env, key, `key:${inboxId}:${which}`);

function publicInbox(r: InboxRow) {
  return {
    id: r.id, slug: r.slug, name: r.name, description: r.description, default_lease_seconds: r.default_lease_seconds, created_at: r.created_at,
    forward_url: r.forward_url,
    forward_events: eventsOf(r.forward_events),
    forward_secret_set: !!r.forward_secret,
    forward_last_status: r.forward_last_status ?? null,
    forward_last_error: r.forward_last_error ?? null,
    forward_last_at: r.forward_last_at ?? null,
    allowed_origins: parseList(r.allowed_origins),
    honeypot_field: r.honeypot_field,
    turnstile_set: !!r.turnstile_secret,
    filters: storedFilters(r.filters),
    daily_limit: r.daily_limit,
    retention_days: r.retention_days,
    email_enabled: !!r.email_enabled,
    email_provider: emailSettingsOf(r).provider,
    email_to: parseList(r.email_to),
    email_from: r.email_from,
    email_rules: storedRules(r.email_rules),
    email_last_status: r.email_last_status,
    email_last_error: r.email_last_error,
    email_last_at: r.email_last_at,
  };
}

const destinationRows = async (env: Env, inboxId: string) =>
  (await env.DB.prepare("SELECT * FROM destinations WHERE inbox_id = ? ORDER BY created_at").bind(inboxId).all<DestinationRow>()).results;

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
  const user = await currentUser(c);
  if (!user) throw new QueueError(401, "unauthenticated", "Send the agent key as 'Authorization: Bearer <key>', or sign in.");
  if (isCrossOriginWrite(c)) throw new QueueError(403, "bad_origin", "Cross-origin request blocked");
  if (inbox.user_id !== user.id) throw new QueueError(404, "not_found", "Inbox not found");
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

/** An inbox the signed-in user owns (routes behind `requireUser`). */
async function ownInbox(c: Ctx): Promise<InboxRow> {
  const inbox = await getInbox(c.env, c.req.param("inboxId") ?? "");
  if (!inbox || inbox.user_id !== c.get("user").id) throw new QueueError(404, "not_found", "Inbox not found");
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

// ---- inboxes -------------------------------------------------------------------------------

inboxRoutes.post("/", requireUser, async (c) => {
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
    `INSERT INTO inboxes (id, user_id, slug, name, description, ingest_key_hash, agent_key_hash, ingest_key_sealed, agent_key_sealed,
       default_lease_seconds, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, slug) DO NOTHING`,
  )
    .bind(id, c.get("user").id, slug, name, description, await sha256Hex(ingest_key), await sha256Hex(agent_key),
      await sealKey(c.env, id, "ingest", ingest_key), await sealKey(c.env, id, "agent", agent_key), lease, Date.now())
    .run();
  if (!res.meta.changes) throw new QueueError(409, "slug_taken", `You already have an inbox with the slug "${slug}"`, "slug");
  return c.json({ ok: true, inbox: publicInbox((await getInbox(c.env, id))!), ingest_key, agent_key }, 201);
});

inboxRoutes.get("/", requireUser, async (c) => {
  const rows = (
    await c.env.DB.prepare(
      `SELECT i.*, ${cappedCount("i.id", "unread")} AS unread_count
       FROM inboxes i WHERE i.user_id = ? ORDER BY i.created_at, i.rowid`,
    )
      .bind(c.get("user").id)
      .all<InboxRow & { unread_count: number }>()
  ).results;
  return c.json({ ok: true, inboxes: rows.map((r) => ({ ...publicInbox(r), unread_count: r.unread_count })) });
});

inboxRoutes.get("/:inboxId", requireUser, async (c) => {
  const inbox = await ownInbox(c);
  const counts = await c.env.DB.prepare(`SELECT ${STATUSES.map((s) => `${cappedCount("?", s)} AS ${s}`).join(", ")}`)
    .bind(...STATUSES.map(() => inbox.id))
    .first();
  return c.json({
    ok: true, inbox: publicInbox(inbox), counts,
    destinations: (await destinationRows(c.env, inbox.id)).map(rowToDestination),
    default_retention_days: await getDefaultRetention(c.env),
  });
});

inboxRoutes.patch("/:inboxId", requireUser, async (c) => {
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

  applyProtection(next, body);
  if (body.turnstile_secret !== undefined) {
    const secret = body.turnstile_secret === null || body.turnstile_secret === "" ? null : optionalText(body.turnstile_secret, "turnstile_secret", 200)!;
    next.turnstile_secret = secret && (await seal(c.env, secret, `turnstile:${inbox.id}`));
  }

  if (EMAIL_KEYS.some((k) => body[k] !== undefined)) {
    // Copies go out through the owner's Cloudflare or Resend account and sender domain.
    if (!c.get("user").owner) throw new QueueError(403, "owner_only", "Only the owner of this instance can set up email copies.");
    applyEmail(next, body);
    try {
      const problem = await forwardingProblem(c.env, emailSettingsOf(next), emailSettingsOf(inbox));
      if (problem) return c.json({ ok: false, error: { code: problem.code, message: problem.message, field: problem.field }, missing: problem.missing }, 400);
    } catch (e) {
      if (e instanceof CfApiError) throw new QueueError(502, "cloudflare_api", "Cloudflare couldn't be asked about those addresses. Check the connection in Account settings.");
      throw e;
    }
  }

  const saved = [
    "name", "description", "default_lease_seconds", "forward_url", "forward_events", "forward_secret", "forward_last_status", "forward_last_error",
    "forward_last_at", "allowed_origins", "honeypot_field", "turnstile_secret", "filters", "daily_limit", "retention_days", "email_enabled",
    "email_provider", "email_to", "email_from", "email_rules",
  ] as const;
  await c.env.DB.prepare(`UPDATE inboxes SET ${saved.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`)
    .bind(...saved.map((k) => next[k]), inbox.id)
    .run();
  return c.json({ ok: true, inbox: publicInbox((await getInbox(c.env, inbox.id))!), ...(generated ? { forward_secret: generated } : {}) });
});

inboxRoutes.delete("/:inboxId", requireUser, async (c) => {
  const inbox = await ownInbox(c);
  await c.env.DB.prepare("DELETE FROM inboxes WHERE id = ?").bind(inbox.id).run(); // messages and replies cascade
  return c.json({ ok: true });
});

/** The old key stops working at once. */
inboxRoutes.post("/:inboxId/rotate-key", requireUser, async (c) => {
  const inbox = await ownInbox(c);
  const which = (await jsonBody(c)).which;
  if (which !== "ingest" && which !== "agent") throw new QueueError(400, "validation", "which must be ingest or agent", "which");
  const key = newKey();
  await c.env.DB.prepare(`UPDATE inboxes SET ${which}_key_hash = ?, ${which}_key_sealed = ? WHERE id = ?`)
    .bind(await sha256Hex(key), await sealKey(c.env, inbox.id, which, key), inbox.id)
    .run();
  return c.json({ ok: true, which, key }, 201);
});

/** Both keys, for the dashboard only. Null for a key made before copies were kept: replacing it fills it in. */
inboxRoutes.get("/:inboxId/keys", requireUser, async (c) => {
  const inbox = await ownInbox(c);
  const open = (sealed: string | null, which: KeyKind) => (sealed ? unseal(c.env, sealed, `key:${inbox.id}:${which}`) : null);
  return c.json({ ok: true, ingest_key: await open(inbox.ingest_key_sealed, "ingest"), agent_key: await open(inbox.agent_key_sealed, "agent") });
});

// ---- chat and push alerts -------------------------------------------------------------------

async function ownDestination(c: Ctx): Promise<{ inbox: InboxRow; row: DestinationRow }> {
  const inbox = await ownInbox(c);
  const row = await c.env.DB.prepare("SELECT * FROM destinations WHERE id = ? AND inbox_id = ?").bind(c.req.param("did"), inbox.id).first<DestinationRow>();
  if (!row) throw new QueueError(404, "not_found", "Destination not found");
  return { inbox, row };
}

const destination = async (env: Env, id: string) => rowToDestination((await env.DB.prepare("SELECT * FROM destinations WHERE id = ?").bind(id).first<DestinationRow>())!);

inboxRoutes.post("/:inboxId/destinations", requireUser, async (c) => {
  const inbox = await ownInbox(c);
  const body = await jsonBody(c);
  const type = body.type;
  if (typeof type !== "string" || !(DESTINATION_TYPES as string[]).includes(type)) throw new QueueError(400, "validation", "Choose Discord, Slack, Telegram or ntfy.", "type");
  const parsed = parseDestinationConfig(type, body.config);
  if (!parsed.ok) throw new QueueError(400, "validation", parsed.message, parsed.field);
  const rules = parseRules(body.rules);
  if (!rules.ok) throw new QueueError(400, "validation", rules.message, "rules");
  if ((await destinationRows(c.env, inbox.id)).length >= MAX_DESTINATIONS_PER_INBOX) {
    throw new QueueError(400, "too_many_destinations", `At most ${MAX_DESTINATIONS_PER_INBOX} destinations per inbox.`);
  }
  const id = newId("dst");
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 60) : parsed.defaultName;
  await c.env.DB.prepare("INSERT INTO destinations (id, inbox_id, type, name, summary, config, enabled, rules, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)")
    .bind(id, inbox.id, type, name, parsed.summary, await sealConfig(c.env, id, parsed.config), JSON.stringify(rules.rules), Date.now())
    .run();
  return c.json({ ok: true, destination: await destination(c.env, id) }, 201);
});

/** Name, on/off and rules can change. The credentials can't: to use different ones, remove it and add it again. */
inboxRoutes.patch("/:inboxId/destinations/:did", requireUser, async (c) => {
  const { row } = await ownDestination(c);
  const body = await jsonBody(c);
  const rules = body.rules === undefined ? null : parseRules(body.rules);
  if (rules && !rules.ok) throw new QueueError(400, "validation", rules.message, "rules");
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 60) : row.name;
  const enabled = typeof body.enabled === "boolean" ? (body.enabled ? 1 : 0) : row.enabled;
  await c.env.DB.prepare("UPDATE destinations SET name = ?, enabled = ?, rules = ? WHERE id = ?")
    .bind(name, enabled, rules?.ok ? JSON.stringify(rules.rules) : row.rules, row.id)
    .run();
  return c.json({ ok: true, destination: await destination(c.env, row.id) });
});

inboxRoutes.delete("/:inboxId/destinations/:did", requireUser, async (c) => {
  const { row } = await ownDestination(c);
  await c.env.DB.prepare("DELETE FROM destinations WHERE id = ?").bind(row.id).run();
  return c.json({ ok: true });
});

const SAMPLE: [string, string][] = [["title", "Test notification"], ["message", "If you can read this, it works."], ["status", "ok"]];

/** Sends a sample to this one destination now, even if it is switched off or its rules wouldn't match. */
inboxRoutes.post("/:inboxId/destinations/:did/test", requireUser, async (c) => {
  const { inbox, row } = await ownDestination(c);
  const url = messageUrl(new URL(c.req.url).origin, inbox.id);
  const outcome = await deliverRow(c.env, row, noticeFrom({ inboxName: inbox.name, contentType: "json", subject: "Test notification", fields: SAMPLE, url, at: Date.now() }));
  if (!outcome.ok) throw new QueueError(502, "delivery_failed", outcome.error);
  return c.json({ ok: true });
});

inboxRoutes.post("/:inboxId/email/test", requireOwner, async (c) => {
  const inbox = await ownInbox(c);
  if (!inbox.email_enabled) throw new QueueError(400, "email_off", "Turn email copies on and save first.");
  const error = await emailMessage(c.env, inbox, {
    id: "test", title: "Test message", fields: SAMPLE, url: messageUrl(new URL(c.req.url).origin, inbox.id), at: Date.now(), isTest: true,
  });
  if (error) throw new QueueError(502, error.code, error.message);
  return c.json({ ok: true });
});

// ---- export --------------------------------------------------------------------------------

/**
 * Raw pages. The dashboard turns them into CSV or JSON in the browser, so a big export costs no CPU here (Workers Free
 * allows 10 ms). `before` is the cursor from the previous page.
 */
inboxRoutes.get("/:inboxId/export", requireUser, async (c) => {
  const inbox = await ownInbox(c);
  const before = c.req.query("before");
  const where = ["m.inbox_id = ?"];
  const args: unknown[] = [inbox.id];
  let total: number | undefined;
  if (before) {
    const [at, id] = before.split(":");
    if (!/^\d+$/.test(at ?? "") || !id) throw new QueueError(400, "validation", "Bad cursor.", "before");
    where.push("(m.created_at < ? OR (m.created_at = ? AND m.id < ?))");
    args.push(Number(at), Number(at), id);
  } else {
    total = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM inbox_messages WHERE inbox_id = ?").bind(inbox.id).first<{ n: number }>())?.n ?? 0;
  }
  const limit = Math.min(1000, Math.max(1, Math.floor(Number(c.req.query("limit") ?? 500)) || 500));
  const rows = (
    await c.env.DB.prepare(
      `SELECT m.id, m.created_at, m.updated_at, m.status, m.source, m.title, m.content_type, m.payload, m.result,
         (SELECT json_group_array(json_object('from', r.sender_name, 'type', r.sender_type, 'body', r.body, 'at', r.created_at))
            FROM message_replies r WHERE r.message_id = m.id) AS replies
       FROM inbox_messages m WHERE ${where.join(" AND ")} ORDER BY m.created_at DESC, m.id DESC LIMIT ?`,
    )
      .bind(...args, limit + 1)
      .all<{ id: string; created_at: number }>()
  ).results;
  const out = rows.slice(0, limit);
  const last = out[out.length - 1];
  return c.json({ ok: true, total, rows: out, next_before: rows.length > limit && last ? `${last.created_at}:${last.id}` : null });
});

// ---- ingest --------------------------------------------------------------------------------

const CONTENT_TYPES: Record<string, ContentType> = {
  "application/json": "json",
  "application/x-www-form-urlencoded": "form",
  "multipart/form-data": "form",
  "text/markdown": "markdown",
  "text/plain": "text",
};

function formToJson(entries: Iterable<[string, unknown]>): string {
  const fields = new Map<string, string | string[]>();
  for (const [k, v] of entries) {
    if (typeof v !== "string") continue; // files are ignored
    const prev = fields.get(k);
    fields.set(k, prev === undefined ? v : [...(Array.isArray(prev) ? prev : [prev]), v]);
  }
  return fields.size ? JSON.stringify(Object.fromEntries(fields)) : "";
}

async function readPayload(c: Ctx, mime: string): Promise<string> {
  if (mime === "multipart/form-data") {
    let bytes: Uint8Array;
    try {
      bytes = await readCapped(c.req.raw, MAX_BODY_BYTES);
    } catch (e) {
      if (e instanceof PayloadError) throw new QueueError(413, e.code, e.message);
      throw e;
    }
    try {
      return formToJson((await new Response(bytes, { headers: { "content-type": c.req.header("content-type")! } }).formData()).entries());
    } catch {
      throw new QueueError(400, "invalid_form", "Malformed multipart body");
    }
  }
  const body = await readBody(c);
  return mime === "application/x-www-form-urlencoded" ? formToJson(new URLSearchParams(body)) : body;
}

/** CORS, for this one endpoint and only for the websites the inbox lists. The ingest key is still required. */
function allowOrigin(c: Ctx, inbox: InboxRow): string | null {
  const origin = c.req.header("Origin");
  c.header("Vary", "Origin");
  if (!origin || !originAllowed(origin, parseList(inbox.allowed_origins))) return null;
  c.header("Access-Control-Allow-Origin", new URL(origin).origin);
  return origin;
}

inboxRoutes.options("/:inboxId/messages", async (c) => {
  const inbox = await getInbox(c.env, c.req.param("inboxId"));
  if (!inbox || !allowOrigin(c, inbox)) return c.body(null, 403);
  c.header("Access-Control-Allow-Methods", "POST, OPTIONS");
  c.header("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization, X-API-Key, X-Title, X-Source");
  c.header("Access-Control-Max-Age", "86400");
  return c.body(null, 204);
});

async function limit(c: Ctx, key: string, max: number, windowSec: number, code: string, message: string): Promise<void> {
  const rl = await hit(c.env, key, windowSec);
  if (rl.count <= max) return;
  c.header("Retry-After", String(rl.resetIn));
  throw new QueueError(429, code, message);
}

async function ingest(c: Ctx): Promise<Response> {
  c.executionCtx.waitUntil(maybeRunMaintenance(c.env).catch((e) => console.error("maintenance failed", e)));
  const inbox = await getInbox(c.env, c.req.param("inboxId") ?? "");
  if (!inbox) throw new QueueError(404, "not_found", "Inbox not found");
  allowOrigin(c, inbox);

  const fromHeader = headerKey(c);
  const key = fromHeader ?? c.req.query("key");
  if (!key) throw new QueueError(401, "missing_api_key", "Send your key as 'Authorization: Bearer <key>'");
  const hash = await sha256Hex(key);
  const scope = hash === inbox.ingest_key_hash ? "ingest" : hash === inbox.agent_key_hash ? "agent" : null;
  if (!scope) throw new QueueError(401, "invalid_api_key", "Invalid API key");
  if (scope === "agent" && !fromHeader) throw new QueueError(403, "wrong_key_scope", "Only the ingest key can be used in the address.");

  const ip = c.req.header("CF-Connecting-IP") ?? "";
  const rateMessage = "Too many messages, try again shortly";
  if (scope === "ingest") {
    // Other websites can't use a form that has a list of its own. Servers send no origin and are not affected.
    const allowed = parseList(inbox.allowed_origins);
    const origin = requestOrigin(c.req.raw);
    if (allowed.length && origin && origin !== new URL(c.req.url).origin && !originAllowed(origin, allowed)) {
      throw new QueueError(403, "origin_not_allowed", "This website isn't allowed to send messages here.");
    }
    if (ip) await limit(c, `visitor:${inbox.id}:${await hashVisitor(c.env, ip)}`, PER_VISITOR_PER_MINUTE, 60, "rate_limited", rateMessage);
  }
  // Counted per key, so a flood on a public form can't block agents handing work to each other.
  await limit(c, `queue:${inbox.id}:${scope}`, INGEST_PER_MINUTE, 60, "rate_limited", rateMessage);

  const mime = (c.req.header("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const contentType = CONTENT_TYPES[mime];
  if (!contentType) throw new QueueError(415, "unsupported_media_type", `Use ${Object.keys(CONTENT_TYPES).join(", ")}`);
  const body = await readPayload(c, mime);
  const screened = scope === "ingest" && body ? await screen(c.env, inbox, contentType, body, ip) : { discard: false, payload: body, redirect: null };

  let id = newId("msg");
  let title = "New message";
  if (!screened.discard) {
    // The daily cap counts what gets in, so floods that pass the other checks can't fill the inbox (or your alerts).
    if (scope === "ingest" && inbox.daily_limit > 0) await limit(c, `day:${inbox.id}`, inbox.daily_limit, 86400, "daily_limit", "Daily limit reached");
    const message = await createMessage(c.env, deferOf(c), inbox, {
      contentType,
      payload: screened.payload,
      title: c.req.header("X-Title"),
      source: c.req.header("X-Source"),
      appUrl: new URL(c.req.url).origin,
    });
    id = message.id;
    title = message.title ?? title;
  }
  // A plain HTML <form> navigates to the answer, so the visitor gets a page (or their own, with `_redirect`).
  if (contentType === "form" && screened.redirect) return c.redirect(screened.redirect, 303);
  if (wantsPage(c, contentType)) return c.html(page("Thanks!", "Your message has been sent.", true), 201);
  return c.json({ ok: true, id, title }, 201);
}

const wantsPage = (c: Ctx, contentType: ContentType | undefined) => contentType === "form" && (c.req.header("accept") ?? "").toLowerCase().includes("text/html");

inboxRoutes.post("/:inboxId/messages", async (c) => {
  try {
    return await ingest(c);
  } catch (e) {
    const mime = (c.req.header("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (e instanceof QueueError && wantsPage(c, CONTENT_TYPES[mime])) return c.html(page("Something went wrong", e.message, false), e.status);
    throw e;
  }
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

messageRoutes.get("/", requireUser, async (c) =>
  c.json({ ok: true, messages: await listAllMessages(c.env, c.get("user").id, c.req.query("status"), c.req.query("limit")) }),
);

// Before `/:id`, which would otherwise take "counts" for a message.
messageRoutes.get("/counts", requireUser, async (c) => c.json({ ok: true, counts: await countAllMessages(c.env, c.get("user").id) }));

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

messageRoutes.patch("/:id", requireUser, async (c) => {
  const body = await jsonBody(c);
  const message = await setStatus(c.env, c.get("user").id, c.req.param("id") ?? "", body.status);
  if (!message) throw new QueueError(404, "not_found", "Message not found");
  return c.json({ ok: true, message });
});

messageRoutes.post("/:id/replies", async (c) => {
  const { message, inbox, sender } = await openMessage(c);
  const out = await addReply(c.env, deferOf(c), inbox, message.id, sender, await jsonBody(c));
  return c.json({ ok: true, ...out }, 201);
});
