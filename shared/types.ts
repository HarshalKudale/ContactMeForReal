// Types shared between the Worker and the dashboard SPA.

export type MappingMode = "server" | "browser";
export type MappingStatus = "active" | "paused";
export type MessageStatus = "sent" | "failed" | "filtered" | "honeypot";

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
  /** Strip HTML tags from every value (values are always escaped in the email either way). */
  stripHtml: boolean;
  /** Require the reply-to field to be present and a valid email address. */
  requireValidReplyTo: boolean;
}

export const DEFAULT_FILTERS: Filters = {
  requiredFields: [],
  allowedFields: [],
  maxFieldLength: 5000,
  maxLinks: 3,
  blockedKeywords: [],
  blockedEmailDomains: [],
  allowedEmailDomains: [],
  blockedIps: [],
  stripHtml: true,
  requireValidReplyTo: false,
};

export interface Mapping {
  id: string;
  slug: string;
  name: string;
  description: string;
  status: MappingStatus;
  mode: MappingMode;
  sender_email: string;
  sender_name: string;
  sender_domain: string;
  receiver_email: string;
  subject_template: string;
  reply_to_field: string;
  allowed_origins: string[];
  honeypot_field: string;
  /** Never returned in full: "" when unset, "••••" + last 4 chars when set. */
  turnstile_secret: string;
  turnstile_enabled: boolean;
  filters: Filters;
  rate_limit_max: number;
  rate_limit_window: number;
  daily_limit: number;
  retention_days: number | null;
  verified_at: number;
  created_at: number;
  updated_at: number;
}

export interface MappingWithStats extends Mapping {
  stats: { sent: number; failed: number; filtered: number; honeypot: number; last_at: number | null };
}

export interface ApiKey {
  id: string;
  mapping_id: string;
  name: string;
  prefix: string;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}

export interface MessageRecord {
  id: string;
  mapping_id: string;
  mapping_name?: string;
  mapping_slug?: string;
  status: MessageStatus;
  is_test: boolean;
  error_code: string | null;
  error_message: string | null;
  sender_email: string;
  receiver_email: string;
  subject: string;
  reply_to: string | null;
  payload: [string, string][];
  email_id: string | null;
  visitor_hash: string | null;
  country: string | null;
  origin: string | null;
  user_agent: string | null;
  auth_via: string | null;
  duration_ms: number | null;
  created_at: number;
}

export interface SessionInfo {
  /** `setup`: no password has been chosen yet, so the first-launch setup page is shown. */
  mode: "password" | "access" | "setup";
  authenticated: boolean;
  email?: string;
  version: string;
}

export interface InstanceInfo {
  auth_mode: "password" | "access";
  base_url: string;
  default_retention_days: number;
  cloudflare: { token_configured: boolean; token_unreadable: boolean; token_source: "env" | "dashboard" | null; account_id: string | null; account_name: string | null };
  mappings: number;
}

export interface AnalyticsPoint {
  /** ISO date (YYYY-MM-DD) or ISO hour (YYYY-MM-DDTHH:00) in UTC. */
  bucket: string;
  sent: number;
  failed: number;
  filtered: number;
  honeypot: number;
}

export interface Analytics {
  range: string;
  granularity: "hour" | "day";
  totals: { total: number; sent: number; failed: number; filtered: number; honeypot: number; avg_duration_ms: number | null };
  series: AnalyticsPoint[];
  by_mapping: { mapping_id: string; name: string; slug: string; sent: number; failed: number; filtered: number; honeypot: number }[];
  top_origins: { origin: string; count: number }[];
  top_countries: { country: string; count: number }[];
  errors: { code: string; count: number }[];
}

export interface DestinationAddress {
  id: string;
  email: string;
  verified: boolean;
  created: string | null;
  verified_at: string | null;
  /** Names of forms currently delivering to this address. */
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

export const RESERVED_FIELDS = ["cf-turnstile-response", "_redirect"] as const;
