import type { Env } from "./env";
import type { ForwardProvider } from "../shared/types";
import { noticeFrom, notifyDestinations } from "./destinations";
import { fieldsOf } from "./fields";
import { ERROR_HINTS, composeSubmission, describeError, sendMail, type DeliveryError } from "./mail";
import { matchesRules, storedRules } from "./match";
import { cleanLine, type Fields } from "./payload";
import { parseList } from "./protection";
import type { Defer, InboxRow, MessageRow } from "./queue";

/** Telling people about a new message: an email copy, and chat or push destinations. Never affects the sender. */

export const messageUrl = (appUrl: string, inboxId: string, messageId?: string) => `${appUrl}/inboxes/${inboxId}${messageId ? `?m=${messageId}` : ""}`;

/** Emails one message to the inbox's addresses. Resolves with why it failed, or null. */
export async function emailMessage(
  env: Env,
  inbox: InboxRow,
  input: { id: string; title: string; fields: Fields; url: string; at: number; isTest?: boolean },
): Promise<DeliveryError | null> {
  let error: DeliveryError | null = null;
  try {
    const composed = composeSubmission({
      inbox: inbox.name, subject: `[${cleanLine(inbox.name, 80)}] ${cleanLine(input.title, 160)}`, fields: input.fields,
      url: input.url, recordId: input.id, at: input.at, isTest: input.isTest,
    });
    await sendMail(env, { provider: inbox.email_provider as ForwardProvider, from: inbox.email_from, fromName: inbox.name, to: parseList(inbox.email_to), composed });
  } catch (e) {
    error = describeError(e);
    console.error("email alert failed", inbox.id, error.code, error.message, ERROR_HINTS[error.code] ?? "");
  }
  await env.DB.prepare("UPDATE inboxes SET email_last_status = ?, email_last_error = ?, email_last_at = ? WHERE id = ?")
    .bind(error ? "failed" : "ok", error ? [error.message.slice(0, 300), ERROR_HINTS[error.code]].filter(Boolean).join(" ") : null, Date.now(), inbox.id)
    .run()
    .catch((e) => console.error("couldn't record an email result", e));
  return error;
}

export function alert(env: Env, defer: Defer, inbox: InboxRow, message: MessageRow, appUrl: string): void {
  const fields = fieldsOf(message.content_type, message.payload);
  const title = message.title ?? "New message";
  const url = messageUrl(appUrl, inbox.id, message.id);
  if (inbox.email_enabled && matchesRules(storedRules(inbox.email_rules), fields)) {
    defer(emailMessage(env, inbox, { id: message.id, title, fields, url, at: message.created_at }));
  }
  defer(notifyDestinations(env, inbox.id, noticeFrom({ inboxName: inbox.name, contentType: message.content_type, subject: title, fields, url, at: message.created_at }), fields));
}
