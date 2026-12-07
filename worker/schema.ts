import type { Env } from "./env";

/**
 * The Worker creates its own tables on first use, so a deploy needs no separate migration step (the Deploy to Cloudflare
 * flow provisions the database during `wrangler deploy`, i.e. after any pre-deploy command would have run).
 *
 * Add a change as a new entry in `MIGRATIONS`. Each step must be safe to run again if a deploy is interrupted.
 * Version 12 is the first released shape; it also tidies up databases made while the app was still in development.
 */
export const MIGRATIONS: { version: number; run: (db: D1Database) => Promise<void> }[] = [{ version: 12, run: createSchema }];

const VERSION_KEY = "schema_version";
const pending = new WeakMap<object, Promise<void>>();

const runStatements = async (db: D1Database, statements: string[]) => {
  await db.batch(statements.map((s) => db.prepare(s)));
};

async function columnsOf(db: D1Database, table: string): Promise<Set<string>> {
  const r = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  return new Set(r.results.map((c) => c.name));
}

/** What an inbox gained after the development databases were first made. New databases get these from `CREATE TABLE`. */
const INBOX_SETTINGS: [string, string][] = [
  ["allowed_origins", "TEXT NOT NULL DEFAULT '[]'"],
  ["honeypot_field", "TEXT NOT NULL DEFAULT '_gotcha'"],
  ["turnstile_secret", "TEXT"],
  ["filters", "TEXT NOT NULL DEFAULT '{}'"],
  ["daily_limit", "INTEGER NOT NULL DEFAULT 0"],
  ["retention_days", "INTEGER"],
  ["email_enabled", "INTEGER NOT NULL DEFAULT 0"],
  ["email_provider", "TEXT NOT NULL DEFAULT 'cloudflare'"],
  ["email_to", "TEXT NOT NULL DEFAULT '[]'"],
  ["email_from", "TEXT NOT NULL DEFAULT ''"],
  ["email_rules", "TEXT NOT NULL DEFAULT '[]'"],
  ["email_last_status", "TEXT"],
  ["email_last_error", "TEXT"],
  ["email_last_at", "INTEGER"],
  // The keys again, encrypted, so their owner can look them up. Requests are still checked against the hashes.
  ["ingest_key_sealed", "TEXT"],
  ["agent_key_sealed", "TEXT"],
];

export async function createSchema(db: D1Database): Promise<void> {
  // The old form and webhook side, from development databases. Children first: they reference `mappings`.
  if ((await columnsOf(db, "destinations")).has("mapping_id")) await db.prepare("DROP TABLE destinations").run();
  await runStatements(db, ["DROP TABLE IF EXISTS messages", "DROP TABLE IF EXISTS api_keys", "DROP TABLE IF EXISTS mappings", "DROP TABLE IF EXISTS email_tests"]);

  await runStatements(db, [
    `CREATE TABLE IF NOT EXISTS settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    // Fixed-window counters for rate limiting.
    `CREATE TABLE IF NOT EXISTS rate_counters (
      key        TEXT PRIMARY KEY,
      count      INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )`,
    "CREATE INDEX IF NOT EXISTS idx_rate_counters_expires ON rate_counters(expires_at)",
    `CREATE TABLE IF NOT EXISTS users (
      id              TEXT PRIMARY KEY,
      email           TEXT UNIQUE NOT NULL,
      password_hash   TEXT,
      created_at      INTEGER NOT NULL,
      master_key_hash TEXT,
      master_key_sealed TEXT
    )`,
    // Only pending invites are kept; accepting one deletes it.
    `CREATE TABLE IF NOT EXISTS invites (
      id         TEXT PRIMARY KEY,
      email      TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS inboxes (
      id                    TEXT PRIMARY KEY,
      user_id               TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      slug                  TEXT NOT NULL,
      name                  TEXT NOT NULL,
      description           TEXT,
      ingest_key_hash       TEXT UNIQUE NOT NULL,
      agent_key_hash        TEXT UNIQUE NOT NULL,
      default_lease_seconds INTEGER NOT NULL DEFAULT 300,
      created_at            INTEGER NOT NULL,
      forward_url           TEXT,
      forward_secret        TEXT,
      forward_events        TEXT DEFAULT 'message.created',
      forward_last_status   TEXT,
      forward_last_error    TEXT,
      forward_last_at       INTEGER,
      ${INBOX_SETTINGS.map(([name, type]) => `${name} ${type}`).join(",\n      ")},
      UNIQUE(user_id, slug)
    )`,
    `CREATE TABLE IF NOT EXISTS inbox_messages (
      id               TEXT PRIMARY KEY,
      inbox_id         TEXT NOT NULL REFERENCES inboxes(id) ON DELETE CASCADE,
      source           TEXT,
      title            TEXT,
      content_type     TEXT NOT NULL CHECK (content_type IN ('json','markdown','form','text')),
      payload          TEXT NOT NULL,
      status           TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread','claimed','done','failed')),
      claimed_by       TEXT,
      claim_expires_at INTEGER,
      attempts         INTEGER NOT NULL DEFAULT 0,
      result           TEXT,
      created_at       INTEGER NOT NULL,
      updated_at       INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS message_replies (
      id          TEXT PRIMARY KEY,
      message_id  TEXT NOT NULL REFERENCES inbox_messages(id) ON DELETE CASCADE,
      sender_type TEXT NOT NULL CHECK (sender_type IN ('human','agent')),
      sender_name TEXT NOT NULL,
      body        TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    )`,
    // Chat and push alerts. The whole config is a credential, so it is stored sealed.
    `CREATE TABLE IF NOT EXISTS destinations (
      id          TEXT PRIMARY KEY,
      inbox_id    TEXT NOT NULL REFERENCES inboxes(id) ON DELETE CASCADE,
      type        TEXT NOT NULL,
      name        TEXT NOT NULL,
      summary     TEXT NOT NULL,
      config      TEXT NOT NULL,
      enabled     INTEGER NOT NULL DEFAULT 1,
      rules       TEXT NOT NULL DEFAULT '[]',
      last_status TEXT,
      last_error  TEXT,
      last_at     INTEGER,
      created_at  INTEGER NOT NULL
    )`,
    "CREATE INDEX IF NOT EXISTS idx_inboxes_user ON inboxes(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_inbox_messages_status_created ON inbox_messages(inbox_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_inbox_messages_claim_expiry ON inbox_messages(inbox_id, status, claim_expires_at)",
    "CREATE INDEX IF NOT EXISTS idx_inbox_messages_created ON inbox_messages(inbox_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_replies_message_created ON message_replies(message_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_destinations_inbox ON destinations(inbox_id)",
  ]);

  const inbox = await columnsOf(db, "inboxes");
  for (const [name, type] of [["forward_last_status", "TEXT"], ["forward_last_error", "TEXT"], ["forward_last_at", "INTEGER"], ...INBOX_SETTINGS]) {
    if (!inbox.has(name)) await db.prepare(`ALTER TABLE inboxes ADD COLUMN ${name} ${type}`).run();
  }
  const user = await columnsOf(db, "users");
  for (const name of ["master_key_hash", "master_key_sealed"]) {
    if (!user.has(name)) await db.prepare(`ALTER TABLE users ADD COLUMN ${name} TEXT`).run();
  }
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_master_key ON users(master_key_hash)").run();
}

async function currentVersion(db: D1Database): Promise<number> {
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(VERSION_KEY).first<{ value: string }>();
    return row ? Number(row.value) || 0 : 0;
  } catch {
    return 0; // `settings` doesn't exist yet: brand-new database
  }
}

/** Runs every migration newer than the recorded version. Exported so tests can run it against a real SQLite. */
export async function migrate(db: D1Database): Promise<void> {
  let version = await currentVersion(db);
  for (const m of MIGRATIONS) {
    if (m.version <= version) continue;
    await m.run(db);
    await db
      .prepare(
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
    p = migrate(env.DB).catch((e) => {
      pending.delete(env.DB); // let the next request retry
      throw e;
    });
    pending.set(env.DB, p);
  }
  return p;
}
