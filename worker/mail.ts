import type { Env } from "./env";
import type { ForwardProvider } from "../shared/types";
import type { Fields } from "./payload";
import { cleanLine } from "./payload";
import { isEmail } from "./filters";
import { sendViaResend } from "./resend-api";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export interface Composed {
  subject: string;
  html: string;
  text: string;
  replyTo: string | null;
}

export function composeSubmission(input: {
  inbox: string;
  subject: string;
  fields: Fields;
  /** Opens the message in the dashboard. */
  url: string;
  recordId: string;
  at: number;
  isTest?: boolean;
}): Composed {
  const { fields } = input;
  const subject = input.isTest ? `[Test] ${input.subject}` : input.subject;
  // Hitting reply answers whoever filled in the form.
  const email = fields.find(([k]) => k.toLowerCase() === "email")?.[1] ?? "";
  const replyTo = isEmail(email) ? email : null;
  const when = new Date(input.at).toUTCString();

  const rows = fields
    .map(
      ([k, v]) =>
        `<tr><td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;vertical-align:top;width:150px;color:#6b7280;font-size:13px;font-weight:600">${escapeHtml(k)}</td>` +
        `<td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;vertical-align:top;font-size:14px;color:#111827;white-space:pre-wrap;word-break:break-word">${escapeHtml(v)}</td></tr>`,
    )
    .join("");
  const footerBits = [`Inbox: ${escapeHtml(input.inbox)}`, `Received: ${escapeHtml(when)}`, `<a href="${escapeHtml(input.url)}" style="color:#9ca3af">Open in TicketBoard</a>`];

  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">` +
    `<div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden">` +
    `<div style="padding:18px 20px;border-bottom:1px solid #e5e7eb"><div style="font-size:12px;color:#6b7280;text-transform:none">${input.isTest ? "Test submission · " : ""}${escapeHtml(input.inbox)}</div>` +
    `<div style="font-size:17px;font-weight:700;color:#111827;margin-top:2px">${escapeHtml(subject)}</div></div>` +
    `<table style="width:100%;border-collapse:collapse" cellpadding="0" cellspacing="0">${rows}</table>` +
    (replyTo
      ? `<div style="padding:12px 16px;background:#fff7ed;color:#9a3412;font-size:13px">Hit reply to respond to <b>${escapeHtml(replyTo)}</b>.</div>`
      : "") +
    `<div style="padding:12px 16px;color:#9ca3af;font-size:12px">${footerBits.join(" · ")}</div></div></body></html>`;

  const text =
    fields.map(([k, v]) => `${k}:\n${v}`).join("\n\n") +
    (replyTo ? `\n\n— Reply to this email to respond to ${replyTo}.` : "") +
    `\n\n--\nInbox: ${input.inbox} | Received: ${when}\n${input.url}`;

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
  E_RECIPIENT_PLAN_RESTRICTED:
    "An address isn't a verified destination, and this Cloudflare account can only send to verified ones (that's the Workers Free plan). Verify it under Email Routing → Destination addresses, or, if the account is on Workers Paid, set the plan under Account settings → Cloudflare.",
  E_RECIPIENT_NOT_ALLOWED: "An address isn't allowed for this binding, or the sender domain isn't onboarded.",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "The sender domain is not onboarded to Email Sending. Onboard it under Compute → Email Service → Email Sending.",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "The sender domain has no Email Sending configuration.",
  E_EMAIL_SENDING_NOT_READY: "Domain onboarding is still in progress. Retry in a few minutes.",
  E_RATE_LIMIT_EXCEEDED: "Cloudflare's per-zone sending rate limit was hit. Retry shortly.",
  E_DAILY_LIMIT_EXCEEDED: "Cloudflare's daily sending quota was reached.",
  E_RECIPIENT_SUPPRESSED: "An address is on Cloudflare's suppression list.",
  E_RESEND_DOMAIN_NOT_VERIFIED: "The sender domain isn't verified in Resend. Add the DNS records Resend shows for it, then try again.",
  E_RESEND_TEST_DOMAIN: "Resend only lets its test domain send to your own address. Use a domain you've verified in Resend.",
  E_RESEND_BAD_KEY: "Resend didn't accept the API key. Create a new one and reconnect under Account settings → Resend.",
  E_RESEND_RATE_LIMIT: "Resend's rate limit was hit. Try again in a moment.",
  E_RESEND_QUOTA: "Your Resend sending quota is used up.",
};

export async function sendMail(
  env: Env,
  m: { provider: ForwardProvider; from: string; fromName: string; to: string[]; composed: Composed },
): Promise<{ messageId: string }> {
  const fromName = cleanLine(m.fromName, 80).replace(/[<>"\;:,@]/g, "");
  if (m.provider === "resend") {
    return sendViaResend(env, { from: m.from, fromName, to: m.to, subject: m.composed.subject, html: m.composed.html, text: m.composed.text, replyTo: m.composed.replyTo });
  }
  return env.EMAIL.send({
    to: m.to,
    from: fromName ? { email: m.from, name: fromName } : m.from,
    subject: m.composed.subject,
    html: m.composed.html,
    text: m.composed.text,
    ...(m.composed.replyTo ? { replyTo: m.composed.replyTo } : {}),
  });
}
