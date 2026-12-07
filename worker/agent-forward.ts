import type { Env } from "./env";
import { hmac, toHex } from "./crypto";
import { seal, unseal } from "./secret-box";
import type { Defer, InboxRow, MessageRow, ReplyRow } from "./queue";

/**
 * Outbound webhooks for the agent inbox.
 *
 * `POST forward_url` with `{ event, inbox_id, message, reply? }`. When the inbox has a signing secret the request carries
 *   X-Inbox-Timestamp: <unix seconds>
 *   X-Inbox-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">
 * so a receiver can check both who sent it and that it isn't an old request replayed. `message.replied` includes the
 * reply's sender, so an agent can ignore its own replies instead of answering itself forever.
 *
 * The address is typed in by a person and then called by the Worker, so it is checked before it is stored: https only,
 * no credentials, no IP addresses or local names. Redirects are never followed.
 */
export const FORWARD_EVENTS = ["message.created", "message.replied"] as const;
export type ForwardEvent = (typeof FORWARD_EVENTS)[number];

const SEND_TIMEOUT_MS = 5000;

/** The address to store, or null when it isn't acceptable. */
export function parseForwardUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.hash) return null;
  const h = u.hostname;
  if (!h.includes(".") || h.endsWith(".") || h.includes(":") || /^[\d.]+$/.test(h)) return null;
  if (/\.(local|localhost|internal|lan|home|corp|test)$/.test(h)) return null;
  return u.toString();
}

export const eventsOf = (stored: string | null): ForwardEvent[] => {
  const set = new Set((stored ?? "").split(",").map((s) => s.trim()));
  return FORWARD_EVENTS.filter((e) => set.has(e));
};

export const sealForwardSecret = (env: Env, inboxId: string, secret: string) => seal(env, secret, `fwd:${inboxId}`);

export async function signBody(secret: string, timestamp: string, body: string): Promise<string> {
  return `sha256=${toHex(await hmac(secret, `${timestamp}.${body}`))}`;
}

async function deliver(env: Env, inbox: InboxRow, event: ForwardEvent, body: string): Promise<string | null> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "MailLess-Webhook",
    "X-Inbox-Event": event,
    "X-Inbox-Delivery": crypto.randomUUID(),
    "X-Inbox-Timestamp": String(Math.floor(Date.now() / 1000)),
  };
  if (inbox.forward_secret) {
    const secret = await unseal(env, inbox.forward_secret, `fwd:${inbox.id}`);
    // Never fall back to sending it unsigned: the receiver was told to expect a signature.
    if (!secret) return "The signing secret can't be read. Set it again.";
    headers["X-Inbox-Signature"] = await signBody(secret, headers["X-Inbox-Timestamp"], body);
  }
  const url = new URL(inbox.forward_url!);
  // Only for local development and tests: swap the origin *after* the address passed validation.
  const target = env.NOTIFY_API_BASE ? new URL(url.pathname + url.search, env.NOTIFY_API_BASE).toString() : url.toString();

  let error = "Couldn't reach the address.";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(target, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
      await res.body?.cancel();
      if (res.status >= 200 && res.status < 300) return null;
      if (res.status >= 300 && res.status < 400) return "The address answered with a redirect, which isn't followed.";
      error = `The address answered ${res.status}.`;
      if (res.status < 500) return error;
    } catch (e) {
      error = (e as Error)?.name === "TimeoutError" ? "Timed out after 5 seconds." : "Couldn't reach the address.";
    }
  }
  return error;
}

/** Sends the event after the response, if this inbox wants it. The outcome is recorded on the inbox; it never throws. */
export function dispatch(env: Env, defer: Defer, inbox: InboxRow, event: ForwardEvent, data: { message: MessageRow; reply?: ReplyRow }): void {
  if (!inbox.forward_url || !eventsOf(inbox.forward_events).includes(event)) return;
  const body = JSON.stringify({ event, inbox_id: inbox.id, ...data });
  defer(
    (async () => {
      const error = await deliver(env, inbox, event, body);
      await env.DB.prepare("UPDATE inboxes SET forward_last_status = ?, forward_last_error = ?, forward_last_at = ? WHERE id = ?")
        .bind(error ? "failed" : "ok", error, Date.now(), inbox.id)
        .run();
    })().catch((e) => console.error("webhook forwarding failed", e)),
  );
}
