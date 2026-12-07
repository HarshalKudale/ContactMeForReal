import type { Env } from "./env";
import { dispatch } from "./webhook";
import { alert } from "./alerts";
import { MAX_BODY_BYTES, cleanLine } from "./payload";
import { hit } from "./ratelimit";

/**
 * What an inbox does, independent of how it was asked: the REST routes and the MCP tools both call these, so
 * validation, state changes and outbound webhooks can't differ between them.
 */

export const STATUSES = ["unread", "claimed", "done", "failed"] as const;
export type Status = (typeof STATUSES)[number];
export type ContentType = "json" | "markdown" | "form" | "text";
export type SenderType = "agent" | "human";
/** `ctx.waitUntil`: work that carries on after the response. */
export type Defer = (work: Promise<unknown>) => void;

export const MAX_LEASE_SECONDS = 86400;
export const MAX_NOTE = 10_000;
export const MAX_REPLY = 20_000;
const REPLIES_PER_MINUTE = 60;
/** Counts stop here (shown as "999+"): D1 bills rows read, and a long history must not make every refresh expensive. */
export const COUNT_CAP = 1000;

/** SQL for a capped count of one inbox's messages in one status. `inbox` is a column or `?`. */
export const cappedCount = (inbox: string, status: Status) =>
  `(SELECT COUNT(*) FROM (SELECT 1 FROM inbox_messages WHERE inbox_id = ${inbox} AND status = '${status}' LIMIT ${COUNT_CAP}))`;

export interface InboxRow {
  id: string;
  user_id: string;
  slug: string;
  name: string;
  description: string | null;
  ingest_key_hash: string;
  agent_key_hash: string;
  forward_url: string | null;
  forward_secret: string | null;
  forward_events: string | null;
  forward_last_status: string | null;
  forward_last_error: string | null;
  forward_last_at: number | null;
  default_lease_seconds: number;
  created_at: number;
  allowed_origins: string;
  honeypot_field: string;
  turnstile_secret: string | null;
  filters: string;
  daily_limit: number;
  retention_days: number | null;
  email_enabled: number;
  email_provider: string;
  email_to: string;
  email_from: string;
  email_rules: string;
  email_last_status: string | null;
  email_last_error: string | null;
  email_last_at: number | null;
  ingest_key_sealed: string | null;
  agent_key_sealed: string | null;
}

export interface MessageRow {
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

export interface ReplyRow {
  id: string;
  message_id: string;
  sender_type: SenderType;
  sender_name: string;
  body: string;
  created_at: number;
}

/** A refusal the caller should be told about. `status` is the HTTP status the REST routes answer with. */
export class QueueError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 501 | 502,
    public code: string,
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

const invalid = (field: string, message: string) => new QueueError(400, "validation", message, field);

export const newId = (prefix: "inb" | "msg" | "rep" | "dst") => `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;

export function optionalText(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !value.trim() || value.length > max) throw invalid(field, `${field} must be text of at most ${max} characters`);
  return value.trim();
}

export function requiredText(value: unknown, field: string, max: number): string {
  const v = optionalText(value, field, max);
  if (v === undefined) throw invalid(field, `${field} is required`);
  return v;
}

export function parseStatus(value: unknown): Status {
  if (typeof value !== "string" || !(STATUSES as readonly string[]).includes(value)) throw invalid("status", `status must be ${STATUSES.join(", ")}`);
  return value as Status;
}

export function parseLease(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_LEASE_SECONDS) {
    throw invalid(field, `${field} must be a whole number from 1 to ${MAX_LEASE_SECONDS}`);
  }
  return value;
}

export const getInbox = (env: Env, id: string) => env.DB.prepare("SELECT * FROM inboxes WHERE id = ?").bind(id).first<InboxRow>();
export const getMessage = (env: Env, id: string) => env.DB.prepare("SELECT * FROM inbox_messages WHERE id = ?").bind(id).first<MessageRow>();

export const repliesOf = async (env: Env, messageId: string) =>
  (await env.DB.prepare("SELECT * FROM message_replies WHERE message_id = ? ORDER BY created_at, rowid").bind(messageId).all<ReplyRow>()).results;

export const withReplies = async (env: Env, message: MessageRow) => ({ ...message, replies: await repliesOf(env, message.id) });

const pageSize = (limit: unknown) => Math.min(100, Math.max(1, Math.floor(Number(limit ?? 50)) || 50));

/** Newest first. */
export async function listMessages(env: Env, inboxId: string, status: unknown, limit: unknown): Promise<MessageRow[]> {
  const wanted = status === undefined || status === null || status === "" ? null : parseStatus(status);
  const max = pageSize(limit);
  const rows = await env.DB.prepare(`SELECT * FROM inbox_messages WHERE inbox_id = ?${wanted ? " AND status = ?" : ""} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
    .bind(inboxId, ...(wanted ? [wanted] : []), max)
    .all<MessageRow>();
  return rows.results;
}

/**
 * One status across all of a user's inboxes, newest first. Each inbox gives up at most `max` rows through its index before
 * they are merged: filtering on `inbox_id IN (...)` would read and sort the whole history on every refresh.
 */
export async function listAllMessages(env: Env, userId: string, status: unknown, limit: unknown): Promise<MessageRow[]> {
  const wanted = parseStatus(status);
  const max = pageSize(limit);
  const rows = await env.DB.prepare(
    `SELECT m.* FROM inboxes i JOIN inbox_messages m ON m.rowid IN (
       SELECT rowid FROM inbox_messages WHERE inbox_id = i.id AND status = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
     )
     WHERE i.user_id = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`,
  )
    .bind(wanted, max, userId, max)
    .all<MessageRow>();
  return rows.results;
}

/**
 * How many messages are in each status across a user's inboxes. Capped over all of them together, not inbox by inbox, so
 * the rows read don't grow with the number of inboxes.
 */
export async function countAllMessages(env: Env, userId: string): Promise<Record<Status, number>> {
  const count = (status: Status) =>
    `(SELECT COUNT(*) FROM (SELECT 1 FROM inbox_messages WHERE inbox_id IN (SELECT id FROM inboxes WHERE user_id = ?) AND status = '${status}' LIMIT ${COUNT_CAP}))`;
  const row = await env.DB.prepare(`SELECT ${STATUSES.map((s) => `${count(s)} AS ${s}`).join(", ")}`)
    .bind(...STATUSES.map(() => userId))
    .first<Record<Status, number>>();
  return row!;
}

/** GitHub can't set a title, so name its events by what they are about. */
function githubTitle(record: Record<string, unknown>): string {
  if (typeof record.zen === "string" && record.hook_id !== undefined) return "GitHub webhook connected";
  const about = (record.issue ?? record.pull_request ?? record.discussion) as { title?: unknown } | undefined;
  if (typeof about?.title !== "string") return "";
  return typeof record.action === "string" ? `${about.title} (${record.action})` : about.title;
}

/** A short summary for lists: a Markdown heading or first line, the JSON / form `title`, `subject` or `event`, or what a GitHub event is about. */
function deriveTitle(type: ContentType, payload: string): string {
  let found = "";
  if (type === "json" || type === "form") {
    const data = JSON.parse(payload) as unknown;
    if (data && typeof data === "object") {
      const record = data as Record<string, unknown>;
      found = ["title", "subject", "event"].map((k) => record[k]).find((v): v is string => typeof v === "string" && !!v.trim()) ?? githubTitle(record);
    }
  } else {
    const lines = payload.split("\n").map((l) => l.trim()).filter(Boolean);
    const heading = type === "markdown" ? lines.find((l) => /^#{1,6}\s/.test(l)) : undefined;
    found = (heading ?? lines[0] ?? "").replace(/^#{1,6}\s+/, "");
  }
  return cleanLine(found) || "New message";
}

/** `payload` is stored exactly as given. For `json` and `form` it must already be JSON text. `appUrl` is for alert links. */
export async function createMessage(
  env: Env,
  defer: Defer,
  inbox: InboxRow,
  input: { contentType: ContentType; payload: string; title?: string | null; source?: string | null; appUrl: string },
): Promise<MessageRow> {
  const { contentType, payload } = input;
  if (new TextEncoder().encode(payload).length > MAX_BODY_BYTES) throw new QueueError(413, "payload_too_large", `Payload exceeds ${MAX_BODY_BYTES} bytes`);
  if (!payload.trim()) throw new QueueError(400, "empty_body", "The message is empty");
  if (contentType === "json" || contentType === "form") {
    try {
      JSON.parse(payload);
    } catch {
      throw new QueueError(400, "invalid_json", "Body is not valid JSON");
    }
  }
  const now = Date.now();
  const message: MessageRow = {
    id: newId("msg"), inbox_id: inbox.id, source: cleanLine(input.source ?? "", 80) || null,
    title: cleanLine(input.title ?? "") || deriveTitle(contentType, payload), content_type: contentType, payload,
    status: "unread", claimed_by: null, claim_expires_at: null, attempts: 0, result: null, created_at: now, updated_at: now,
  };
  await env.DB.prepare("INSERT INTO inbox_messages (id, inbox_id, source, title, content_type, payload, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(message.id, message.inbox_id, message.source, message.title, message.content_type, message.payload, now, now)
    .run();
  dispatch(env, defer, inbox, "message.created", { message });
  alert(env, defer, inbox, message, input.appUrl);
  return message;
}

/** Takes the oldest message that is unread, or claimed with a lease that has run out. Null when there is nothing. */
export async function claimNext(env: Env, inbox: InboxRow, workerId: unknown, leaseSeconds: unknown) {
  const worker = requiredText(workerId, "worker_id", 100);
  const lease = parseLease(leaseSeconds ?? inbox.default_lease_seconds, "lease_seconds");
  // One statement, so it is atomic: D1 runs writes one at a time and two claimers can't get the same row.
  const now = Date.now();
  // The two kinds of available message are looked up separately so each uses an index: one OR condition would make SQLite
  // read and sort the inbox's whole history on every claim.
  const message = await env.DB.prepare(
    `UPDATE inbox_messages
     SET status = 'claimed', claimed_by = ?, claim_expires_at = ?, attempts = attempts + 1, updated_at = ?
     WHERE id = (
       SELECT id FROM (
         SELECT * FROM (SELECT id, created_at, rowid AS seq FROM inbox_messages WHERE inbox_id = ? AND status = 'unread' ORDER BY created_at, rowid LIMIT 1)
         UNION ALL
         SELECT * FROM (SELECT id, created_at, rowid AS seq FROM inbox_messages WHERE inbox_id = ? AND status = 'claimed' AND claim_expires_at < ? ORDER BY created_at, rowid LIMIT 1)
       )
       ORDER BY created_at, seq
       LIMIT 1
     )
     RETURNING *`,
  )
    .bind(worker, now + lease * 1000, now, inbox.id, inbox.id, now)
    .first<MessageRow>();
  return message ? withReplies(env, message) : null;
}

/**
 * Ends a claim. Only a claimed message can be ended, and when `workerId` is given it must still hold the claim: without
 * it, a worker whose lease ran out could finish a message that someone else has since claimed.
 */
async function release(env: Env, id: string, status: Status, note: string | undefined, workerId: unknown): Promise<MessageRow> {
  const worker = optionalText(workerId, "worker_id", 100);
  const message = await env.DB.prepare(
    `UPDATE inbox_messages SET status = ?, result = ?, claimed_by = NULL, claim_expires_at = NULL, updated_at = ?
     WHERE id = ? AND status = 'claimed'${worker ? " AND claimed_by = ?" : ""}
     RETURNING *`,
  )
    .bind(status, note ?? null, Date.now(), id, ...(worker ? [worker] : []))
    .first<MessageRow>();
  if (!message) throw new QueueError(409, "not_claimed", worker ? `This message isn't claimed by "${worker}"` : "This message isn't claimed");
  return message;
}

export const ack = (env: Env, id: string, input: { result?: unknown; worker_id?: unknown }) =>
  release(env, id, "done", optionalText(input.result, "result", MAX_NOTE), input.worker_id);

export function nack(env: Env, id: string, input: { requeue?: unknown; reason?: unknown; worker_id?: unknown }) {
  if (typeof input.requeue !== "boolean") throw invalid("requeue", "requeue must be true or false");
  return release(env, id, input.requeue ? "unread" : "failed", optionalText(input.reason, "reason", MAX_NOTE), input.worker_id);
}

/**
 * A manual move (inbox actions, board drag and drop). Moving into `claimed` is a hold by a person with no expiry, so no
 * agent picks it up; moving out clears the claim. Null when the message isn't one of this user's.
 */
export async function setStatus(env: Env, userId: string, id: string, value: unknown): Promise<MessageRow | null> {
  const status = parseStatus(value);
  return env.DB.prepare(
    `UPDATE inbox_messages SET
       claimed_by = CASE WHEN ? <> 'claimed' THEN NULL WHEN status = 'claimed' THEN claimed_by ELSE 'human' END,
       claim_expires_at = CASE WHEN ? = 'claimed' AND status = 'claimed' THEN claim_expires_at END,
       status = ?,
       updated_at = ?
     WHERE id = ? AND inbox_id IN (SELECT id FROM inboxes WHERE user_id = ?)
     RETURNING *`,
  )
    .bind(status, status, status, Date.now(), id, userId)
    .first<MessageRow>();
}

/** `senderType` comes from how the caller signed in, never from the request. `reopen` only revives finished work. */
export async function addReply(
  env: Env,
  defer: Defer,
  inbox: InboxRow,
  messageId: string,
  senderType: SenderType,
  input: { body?: unknown; sender_name?: unknown; reopen?: unknown },
) {
  const body = requiredText(input.body, "body", MAX_REPLY);
  const name = cleanLine(requiredText(input.sender_name, "sender_name", 100), 100);
  if (input.reopen !== undefined && typeof input.reopen !== "boolean") throw invalid("reopen", "reopen must be true or false");
  // Two agents subscribed to `message.replied` (or one that answers itself) would otherwise go round forever. People and
  // agents are counted apart, so such a loop can't stop a person from replying.
  const rl = await hit(env, `reply:${inbox.id}:${senderType}`, 60);
  if (rl.count > REPLIES_PER_MINUTE) throw new QueueError(429, "rate_limited", `Too many replies, try again in ${rl.resetIn}s`);
  const reply: ReplyRow = { id: newId("rep"), message_id: messageId, sender_type: senderType, sender_name: name, body, created_at: Date.now() };
  await env.DB.batch([
    env.DB.prepare("INSERT INTO message_replies (id, message_id, sender_type, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(reply.id, reply.message_id, reply.sender_type, reply.sender_name, reply.body, reply.created_at),
    // A message someone is holding stays with them.
    env.DB.prepare(
      `UPDATE inbox_messages SET updated_at = ?${input.reopen ? ", status = CASE WHEN status IN ('done','failed') THEN 'unread' ELSE status END" : ""} WHERE id = ?`,
    ).bind(reply.created_at, messageId),
  ]);
  const message = (await getMessage(env, messageId))!;
  dispatch(env, defer, inbox, "message.replied", { message, reply });
  return { reply, status: message.status };
}
