-- The tables of a development database at schema version 10, before the old form and webhook side was removed.
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE mappings (
  id                 TEXT PRIMARY KEY,
  slug               TEXT NOT NULL UNIQUE,
  name               TEXT NOT NULL,
  description        TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  mode               TEXT NOT NULL CHECK (mode IN ('server','browser')),

  sender_email       TEXT NOT NULL,
  sender_name        TEXT NOT NULL DEFAULT '',
  sender_domain      TEXT NOT NULL,
  receiver_email     TEXT NOT NULL,

  subject_template   TEXT NOT NULL DEFAULT '[{{mapping}}] New message from {{name}}',
  reply_to_field     TEXT NOT NULL DEFAULT 'email',

  allowed_origins    TEXT NOT NULL DEFAULT '[]',   
  honeypot_field     TEXT NOT NULL DEFAULT '',
  turnstile_secret   TEXT NOT NULL DEFAULT '',
  filters            TEXT NOT NULL DEFAULT '{}',   

  rate_limit_max     INTEGER NOT NULL DEFAULT 5,
  rate_limit_window  INTEGER NOT NULL DEFAULT 60,  
  daily_limit        INTEGER NOT NULL DEFAULT 200, 
  retention_days     INTEGER,                      

  verified_at        INTEGER NOT NULL,             
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
, forward_enabled INTEGER NOT NULL DEFAULT 0, forward_to TEXT NOT NULL DEFAULT '[]', forward_provider TEXT NOT NULL DEFAULT 'cloudflare', kind TEXT NOT NULL DEFAULT 'generic', signing_scheme TEXT NOT NULL DEFAULT '', signing_secret TEXT NOT NULL DEFAULT '', forward_rules TEXT NOT NULL DEFAULT '[]');
CREATE TABLE api_keys (
  id           TEXT PRIMARY KEY,
  mapping_id   TEXT NOT NULL REFERENCES mappings(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  prefix       TEXT NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER
, scope TEXT NOT NULL DEFAULT 'send');
CREATE TABLE destinations (
      id          TEXT PRIMARY KEY,
      mapping_id  TEXT NOT NULL,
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
    );
CREATE TABLE email_tests (
  id             TEXT PRIMARY KEY,
  sender_email   TEXT NOT NULL,
  receiver_email TEXT NOT NULL,
  code_hash      TEXT NOT NULL,
  attempts       INTEGER NOT NULL DEFAULT 0,
  expires_at     INTEGER NOT NULL,
  confirmed_at   INTEGER,
  consumed_at    INTEGER,
  created_at     INTEGER NOT NULL
);
CREATE TABLE rate_counters (
  key         TEXT PRIMARY KEY,
  count       INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE TABLE "messages" (
        id                    TEXT PRIMARY KEY,
        mapping_id            TEXT NOT NULL REFERENCES mappings(id) ON DELETE CASCADE,
        status                TEXT NOT NULL CHECK (status IN ('received','filtered','honeypot')),
        is_test               INTEGER NOT NULL DEFAULT 0,
        read_at               INTEGER,
        starred               INTEGER NOT NULL DEFAULT 0,
        error_code            TEXT,
        error_message         TEXT,
        subject               TEXT NOT NULL DEFAULT '',
        reply_to              TEXT,
        payload               TEXT NOT NULL DEFAULT '[]',
        forward_status        TEXT CHECK (forward_status IN ('sent','failed')),
        forward_from          TEXT NOT NULL DEFAULT '',
        forward_to            TEXT NOT NULL DEFAULT '[]',
        forward_error_code    TEXT,
        forward_error_message TEXT,
        email_id              TEXT,
        visitor_hash          TEXT,
        country               TEXT,
        origin                TEXT,
        user_agent            TEXT,
        auth_via              TEXT,
        duration_ms           INTEGER,
        created_at            INTEGER NOT NULL
      );
CREATE TABLE users (
      id            TEXT PRIMARY KEY,
      email         TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      created_at    INTEGER NOT NULL
    , master_key_hash TEXT);
CREATE TABLE inboxes (
      id                    TEXT PRIMARY KEY,
      user_id               TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      slug                  TEXT NOT NULL,
      name                  TEXT NOT NULL,
      description           TEXT,
      ingest_key_hash       TEXT UNIQUE NOT NULL,
      agent_key_hash        TEXT UNIQUE NOT NULL,
      forward_url           TEXT,
      forward_secret        TEXT,
      forward_events        TEXT DEFAULT 'message.created',
      default_lease_seconds INTEGER NOT NULL DEFAULT 300,
      created_at            INTEGER NOT NULL, forward_last_status TEXT, forward_last_error TEXT, forward_last_at INTEGER,
      UNIQUE(user_id, slug)
    );
CREATE TABLE inbox_messages (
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
    );
CREATE TABLE message_replies (
      id          TEXT PRIMARY KEY,
      message_id  TEXT NOT NULL REFERENCES inbox_messages(id) ON DELETE CASCADE,
      sender_type TEXT NOT NULL CHECK (sender_type IN ('human','agent')),
      sender_name TEXT NOT NULL,
      body        TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );
CREATE TABLE invites (
      id         TEXT PRIMARY KEY,
      email      TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
CREATE INDEX idx_api_keys_mapping ON api_keys(mapping_id);
CREATE INDEX idx_messages_mapping_created ON messages(mapping_id, created_at DESC);
CREATE INDEX idx_messages_created ON messages(created_at DESC);
CREATE INDEX idx_messages_status ON messages(status, created_at DESC);
CREATE INDEX idx_messages_unread ON messages(mapping_id, read_at, created_at DESC);
CREATE INDEX idx_rate_counters_expires ON rate_counters(expires_at);
CREATE INDEX idx_destinations_mapping ON destinations(mapping_id);
CREATE INDEX idx_inboxes_user ON inboxes(user_id);
CREATE INDEX idx_inbox_messages_status_created ON inbox_messages(inbox_id, status, created_at);
CREATE INDEX idx_inbox_messages_claim_expiry ON inbox_messages(inbox_id, status, claim_expires_at);
CREATE INDEX idx_replies_message_created ON message_replies(message_id, created_at);
CREATE UNIQUE INDEX idx_users_master_key ON users(master_key_hash);
