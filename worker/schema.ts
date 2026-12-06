import type { Env } from "./env";
import { splitStatements } from "./sql";
import init from "../migrations/0001_init.sql";

/**
 * The Worker creates/updates its own tables on first use, so the deploy needs no separate
 * `d1 migrations apply` step (the Deploy to Cloudflare flow provisions the database during
 * `wrangler deploy`, i.e. after any pre-deploy command would have run).
 *
 * The files in /migrations stay the single source of truth; every statement must be idempotent
 * (`IF NOT EXISTS`) because `wrangler d1 migrations apply` may have applied it already.
 */
export const MIGRATIONS: { version: number; sql: string }[] = [{ version: 1, sql: init }];

const VERSION_KEY = "schema_version";
const pending = new WeakMap<object, Promise<void>>();

async function currentVersion(env: Env): Promise<number> {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(VERSION_KEY).first<{ value: string }>();
    return row ? Number(row.value) || 0 : 0;
  } catch {
    return 0; // `settings` doesn't exist yet: brand-new database
  }
}

async function migrate(env: Env): Promise<void> {
  let version = await currentVersion(env);
  for (const m of MIGRATIONS) {
    if (m.version <= version) continue;
    await env.DB.batch(splitStatements(m.sql).map((s) => env.DB.prepare(s)));
    await env.DB.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
      .bind(VERSION_KEY, String(m.version), Date.now())
      .run();
    version = m.version;
  }
}

/** Idempotent and memoised per database binding, so only the first request in an isolate pays for the check. */
export function ensureSchema(env: Env): Promise<void> {
  let p = pending.get(env.DB);
  if (!p) {
    p = migrate(env).catch((e) => {
      pending.delete(env.DB); // let the next request retry
      throw e;
    });
    pending.set(env.DB, p);
  }
  return p;
}
