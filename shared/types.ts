// Types shared between the Worker and the dashboard SPA.

export type WorkersPlan = "free" | "paid";
/** `auto` follows what Cloudflare reports for the connected token; `free`/`paid` are a manual override. */
export type WorkersPlanSetting = "auto" | WorkersPlan;

export interface Filters {
  /** Fields that must be present and non-empty, otherwise the submission is rejected (422). */
  requiredFields: string[];
  /** If non-empty, every other field is dropped before sending. */
  allowedFields: string[];
  /** Per-field maximum length (characters). Longer values are rejected. */
  maxFieldLength: number;
  /** Max number of links (http/https/www) across all fields. null = unlimited. */
  maxLinks: number | null;
  /** Case-insensitive substrings. Any hit rejects the submission. */
  blockedKeywords: string[];
  /** Reply-To domains that are rejected (e.g. mailinator.com). */
  blockedEmailDomains: string[];
  /** If non-empty, only these Reply-To domains are accepted. */
  allowedEmailDomains: string[];
  /** Visitor IPs that are always rejected. */
  blockedIps: string[];
  /** Strip HTML tags from every value (values are always escaped when forwarded by email either way). */
  stripHtml: boolean;
  /** Require the reply-to field to be present and a valid email address. */
  requireValidReplyTo: boolean;
}

export const DEFAULT_FILTERS: Filters = {
  requiredFields: [],
  allowedFields: [],
  maxFieldLength: 65536,
  maxLinks: null,
  blockedKeywords: [],
  blockedEmailDomains: [],
  allowedEmailDomains: [],
  blockedIps: [],
  stripHtml: false,
  requireValidReplyTo: false,
};

/** Who sends the email copies. */
export type ForwardProvider = "cloudflare" | "resend";

/** One condition on a message's fields. A list of them must all hold ("only when severity is error"). */
export interface MatchRule { field: string; op: "is" | "is_not" | "contains" | "exists"; value: string }

export type DestinationType = "discord" | "slack" | "telegram" | "ntfy";

/** A place a copy of each new message is pushed to (chat or push notifications). The credentials are never sent to the dashboard. */
export interface Destination {
  id: string;
  inbox_id: string;
  type: DestinationType;
  name: string;
  /** Masked, e.g. "Discord · …4821". */
  summary: string;
  enabled: boolean;
  rules: MatchRule[];
  last_status: "ok" | "failed" | null;
  last_error: string | null;
  last_at: number | null;
  created_at: number;
}

export interface SessionInfo {
  /** `setup`: there is no owner account yet, so the first-launch page is shown. */
  mode: "password" | "access" | "setup";
  /** `selfhosted`: one account. `cloud`: the owner invites others. */
  app_mode: "selfhosted" | "cloud";
  authenticated: boolean;
  email?: string;
  /** The first account. Only it sees the instance settings and can send email copies. */
  owner?: boolean;
  version: string;
}

export interface InstanceInfo {
  auth_mode: "password" | "access";
  base_url: string;
  default_retention_days: number;
  cloudflare: { token_configured: boolean; token_unreadable: boolean; token_source: "env" | "dashboard" | null; account_id: string | null; account_name: string | null };
  resend: { configured: boolean; unreadable: boolean; source: "env" | "dashboard" | null };
  forwarding: {
    /** What the dashboard setting says. */
    plan_setting: WorkersPlanSetting;
    /** What forwarding actually assumes right now. On `paid`, recipients don't have to be verified. */
    plan: WorkersPlan;
    /** What Cloudflare reported for the connected token, when it could tell. Best effort. */
    plan_detected: WorkersPlan | null;
  };
}

export interface DestinationAddress {
  id: string;
  email: string;
  verified: boolean;
  created: string | null;
  verified_at: string | null;
  /** Names of inboxes currently emailing copies to this address. */
  used_by: string[];
}

export interface SendingDomain {
  name: string;
  zone: string;
  enabled: boolean;
}

/** A DNS record Cloudflare expects for a sending domain (shown after onboarding so it can be checked). */
export interface SendingDnsRecord {
  type: string;
  name: string;
  content: string;
  priority?: number;
}

export interface OnboardedDomain {
  name: string;
  zone: string;
  enabled: boolean;
  /** Best effort: empty when Cloudflare didn't return the expected records. */
  records: SendingDnsRecord[];
}

/** A sending domain in the connected Resend account. `verified` means Resend will send from it. */
export interface ResendDomain {
  name: string;
  status: string;
  verified: boolean;
}

// ---- inboxes ---------------------------------------------------------------------------------

export type QueueStatus = "unread" | "claimed" | "done" | "failed";

/** One inbox. There is only one kind: forms, scripts, webhooks and agents all post into it and agents work it. */
export interface Inbox {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  default_lease_seconds: number;
  created_at: number;

  forward_url: string | null;
  forward_events: string[];
  forward_secret_set: boolean;
  forward_last_status: "ok" | "failed" | null;
  forward_last_error: string | null;
  forward_last_at: number | null;

  /** Protection for posts made with the ingest key. Websites allowed to send from the browser; empty means no list. */
  allowed_origins: string[];
  honeypot_field: string;
  turnstile_set: boolean;
  filters: Filters;
  /** 0 means no daily cap. */
  daily_limit: number;
  /** Days finished messages are kept. null: the instance default. 0: forever. */
  retention_days: number | null;

  email_enabled: boolean;
  email_provider: ForwardProvider;
  email_to: string[];
  email_from: string;
  /** Email copies are only sent for messages that match. Empty means every message. */
  email_rules: MatchRule[];
  email_last_status: "ok" | "failed" | null;
  email_last_error: string | null;
  email_last_at: number | null;
}

export interface Message {
  id: string;
  inbox_id: string;
  source: string | null;
  title: string | null;
  content_type: "json" | "markdown" | "form" | "text";
  payload: string;
  status: QueueStatus;
  claimed_by: string | null;
  claim_expires_at: number | null;
  attempts: number;
  result: string | null;
  created_at: number;
  updated_at: number;
}

export interface Reply {
  id: string;
  message_id: string;
  sender_type: "human" | "agent";
  sender_name: string;
  body: string;
  created_at: number;
}
