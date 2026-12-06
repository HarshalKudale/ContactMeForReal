export interface SendEmailBinding {
  send(message: {
    to: string | string[];
    from: string | { email: string; name: string };
    subject: string;
    html?: string;
    text?: string;
    replyTo?: string | { email: string; name: string };
    headers?: Record<string, string>;
  }): Promise<{ messageId: string }>;
}

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EMAIL: SendEmailBinding;
  INGEST_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };

  // Secrets
  ADMIN_PASSWORD?: string;
  CF_API_TOKEN?: string;

  // Vars
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  CF_ACCOUNT_ID?: string;
  DEFAULT_RETENTION_DAYS?: string;
}

export const VERSION = "0.1.0";
