import type { Env } from "./env";
import type { Mapping } from "../shared/types";
import type { Fields } from "./payload";
import { cleanLine } from "./payload";
import { isEmail } from "./filters";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function renderSubject(template: string, mappingName: string, fields: Fields): string {
  const lookup = (key: string): string => {
    if (key === "mapping") return mappingName;
    return fields.find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1] ?? "";
  };
  const raw = template.replace(/\{\{\s*([\w.\- ]{1,64}?)\s*\}\}/g, (_, k: string) => cleanLine(lookup(k), 120));
  const line = cleanLine(raw, 200).replace(/\s+from\s*$/i, "");
  return line || `New submission: ${cleanLine(mappingName, 120)}`;
}

export interface Composed {
  subject: string;
  html: string;
  text: string;
  replyTo: string | null;
}

export interface MailMeta {
  recordId: string;
  origin: string | null;
  country: string | null;
  at: number;
  isTest?: boolean;
}

export function composeSubmission(mapping: Mapping, fields: Fields, meta: MailMeta): Composed {
  let subject = renderSubject(mapping.subject_template, mapping.name, fields);
  if (meta.isTest) subject = `[Test] ${subject}`;
  const rt = mapping.reply_to_field
    ? fields.find(([k]) => k.toLowerCase() === mapping.reply_to_field.toLowerCase())?.[1] ?? ""
    : "";
  const replyTo = rt && isEmail(rt) ? rt : null;
  const when = new Date(meta.at).toUTCString();

  const rows = fields
    .map(
      ([k, v]) =>
        `<tr><td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;vertical-align:top;width:150px;color:#6b7280;font-size:13px;font-weight:600">${escapeHtml(k)}</td>` +
        `<td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;vertical-align:top;font-size:14px;color:#111827;white-space:pre-wrap;word-break:break-word">${escapeHtml(v)}</td></tr>`,
    )
    .join("");
  const footerBits = [
    `Mapping: ${escapeHtml(mapping.name)}`,
    meta.origin ? `From: ${escapeHtml(meta.origin)}` : null,
    meta.country ? `Country: ${escapeHtml(meta.country)}` : null,
    `Received: ${escapeHtml(when)}`,
    `Record: ${escapeHtml(meta.recordId)}`,
  ].filter(Boolean);

  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">` +
    `<div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden">` +
    `<div style="padding:18px 20px;border-bottom:1px solid #e5e7eb"><div style="font-size:12px;color:#6b7280;text-transform:none">${meta.isTest ? "Test submission · " : ""}${escapeHtml(mapping.name)}</div>` +
    `<div style="font-size:17px;font-weight:700;color:#111827;margin-top:2px">${escapeHtml(subject)}</div></div>` +
    `<table style="width:100%;border-collapse:collapse" cellpadding="0" cellspacing="0">${rows}</table>` +
    (replyTo
      ? `<div style="padding:12px 16px;background:#fff7ed;color:#9a3412;font-size:13px">Hit reply to respond to <b>${escapeHtml(replyTo)}</b>.</div>`
      : "") +
    `<div style="padding:12px 16px;color:#9ca3af;font-size:12px">${footerBits.join(" · ")}</div></div></body></html>`;

  const text =
    fields.map(([k, v]) => `${k}:\n${v}`).join("\n\n") +
    (replyTo ? `\n\n— Reply to this email to respond to ${replyTo}.` : "") +
    `\n\n--\n${footerBits.map((b) => (b ?? "").replace(/&amp;/g, "&")).join(" | ")}`;

  return { subject, html, text, replyTo };
}

export interface DeliveryError {
  code: string;
  message: string;
}

export function describeError(e: unknown): DeliveryError {
  if (e && typeof e === "object") {
    const err = e as { code?: unknown; message?: unknown; name?: unknown };
    const code = typeof err.code === "string" ? err.code : err instanceof TypeError ? "E_BAD_MESSAGE" : "E_UNKNOWN";
    return { code, message: String(err.message ?? err.name ?? "Unknown error").slice(0, 500) };
  }
  return { code: "E_UNKNOWN", message: String(e).slice(0, 500) };
}

export const ERROR_HINTS: Record<string, string> = {
  E_RECIPIENT_PLAN_RESTRICTED: "The receiver is not a verified destination address. Verify it in Email Routing → Destination addresses.",
  E_RECIPIENT_NOT_ALLOWED: "The receiver is not allowed for this binding or the sender domain is not onboarded.",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "The sender domain is not onboarded to Email Sending. Onboard it under Compute → Email Service → Email Sending.",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "The sender domain has no Email Sending configuration.",
  E_EMAIL_SENDING_NOT_READY: "Domain onboarding is still in progress. Retry in a few minutes.",
  E_RATE_LIMIT_EXCEEDED: "Cloudflare's per-zone sending rate limit was hit. Retry shortly.",
  E_DAILY_LIMIT_EXCEEDED: "Cloudflare's daily sending quota was reached.",
  E_RECIPIENT_SUPPRESSED: "The receiver is on Cloudflare's suppression list.",
};

export async function sendMail(
  env: Env,
  m: { from: string; fromName: string; to: string; composed: Composed },
): Promise<{ messageId: string }> {
  const fromName = cleanLine(m.fromName, 80).replace(/[<>"\;:,@]/g, "");
  return env.EMAIL.send({
    to: m.to,
    from: fromName ? { email: m.from, name: fromName } : m.from,
    subject: m.composed.subject,
    html: m.composed.html,
    text: m.composed.text,
    ...(m.composed.replyTo ? { replyTo: m.composed.replyTo } : {}),
  });
}

export async function sendVerificationCode(
  env: Env,
  p: { from: string; to: string; code: string },
): Promise<{ messageId: string }> {
  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">` +
    `<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:28px;text-align:center">` +
    `<div style="font-size:15px;color:#374151">Your ContactMeForReal confirmation code</div>` +
    `<div style="font-size:38px;font-weight:800;letter-spacing:8px;margin:18px 0;color:#111827">${escapeHtml(p.code)}</div>` +
    `<div style="font-size:13px;color:#6b7280">Enter this code in the dashboard to confirm that <b>${escapeHtml(p.to)}</b> receives mail sent from <b>${escapeHtml(p.from)}</b>. It expires in 15 minutes.</div></div></body></html>`;
  return env.EMAIL.send({
    to: p.to,
    from: { email: p.from, name: "ContactMeForReal" },
    subject: `ContactMeForReal confirmation code: ${p.code}`,
    html,
    text: `Your ContactMeForReal confirmation code is ${p.code}\n\nEnter it in the dashboard to confirm that ${p.to} receives mail sent from ${p.from}. It expires in 15 minutes.`,
  });
}
