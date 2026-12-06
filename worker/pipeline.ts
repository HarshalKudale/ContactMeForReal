import type { Env } from "./env";
import type { MessageStatus } from "../shared/types";
import type { InternalMapping } from "./mappings";
import type { Fields } from "./payload";
import { composeSubmission, describeError, sendMail, type DeliveryError } from "./mail";
import { uuid } from "./crypto";

export interface SubmissionMeta {
  visitorHash: string | null;
  country: string | null;
  origin: string | null;
  userAgent: string | null;
  authVia: "api_key" | "origin" | "dashboard";
  isTest?: boolean;
  startedAt: number;
}

export interface RecordInput {
  id?: string;
  mapping: InternalMapping;
  status: MessageStatus;
  fields: Fields;
  meta: SubmissionMeta;
  subject?: string;
  replyTo?: string | null;
  emailId?: string | null;
  error?: { code: string; message: string } | null;
}

export async function recordMessage(env: Env, r: RecordInput): Promise<string> {
  const id = r.id ?? uuid();
  await env.DB.prepare(
    `INSERT INTO messages (id, mapping_id, status, is_test, error_code, error_message, sender_email, receiver_email, subject, reply_to,
       payload, email_id, visitor_hash, country, origin, user_agent, auth_via, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      r.mapping.id,
      r.status,
      r.meta.isTest ? 1 : 0,
      r.error?.code ?? null,
      r.error?.message ?? null,
      r.mapping.sender_email,
      r.mapping.receiver_email,
      (r.subject ?? "").slice(0, 300),
      r.replyTo ?? null,
      JSON.stringify(r.fields),
      r.emailId ?? null,
      r.meta.visitorHash,
      r.meta.country,
      r.meta.origin?.slice(0, 200) ?? null,
      r.meta.userAgent?.slice(0, 300) ?? null,
      r.meta.authVia,
      Date.now() - r.meta.startedAt,
      Date.now(),
    )
    .run();
  return id;
}

export interface DeliveryOutcome {
  recordId: string;
  status: "sent" | "failed";
  error?: DeliveryError;
}

/** Compose → send via Email Service → store the record. */
export async function deliverSubmission(
  env: Env,
  mapping: InternalMapping,
  fields: Fields,
  meta: SubmissionMeta,
): Promise<DeliveryOutcome> {
  const recordId = uuid();
  const composed = composeSubmission(mapping, fields, {
    recordId,
    origin: meta.origin,
    country: meta.country,
    at: Date.now(),
    isTest: meta.isTest,
  });
  try {
    const res = await sendMail(env, { from: mapping.sender_email, fromName: mapping.sender_name || mapping.name, to: mapping.receiver_email, composed });
    await recordMessage(env, {
      id: recordId,
      mapping,
      status: "sent",
      fields,
      meta,
      subject: composed.subject,
      replyTo: composed.replyTo,
      emailId: res.messageId,
    });
    return { recordId, status: "sent" };
  } catch (e) {
    const error = describeError(e);
    console.error("send failed", mapping.slug, error.code, error.message);
    await recordMessage(env, { id: recordId, mapping, status: "failed", fields, meta, subject: composed.subject, replyTo: composed.replyTo, error });
    return { recordId, status: "failed", error };
  }
}
