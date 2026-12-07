import type { Env } from "./env";
import { randomToken, sha256Hex } from "./crypto";
import { isEmail } from "./filters";

/**
 * Accounts. The first one is the **owner**: on a self-hosted instance it is the only one, in cloud mode it also invites the
 * others. The form and webhook inboxes have no `user_id`, so they belong to the owner alone.
 */
export const OWNER_ID = "usr_admin";
const INVITE_TTL_MS = 7 * 86400_000;

export interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
}

export const normalizeEmail = (value: unknown): string | null => {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return isEmail(email) ? email : null;
};

export const getUser = (env: Env, id: string) => env.DB.prepare("SELECT id, email, password_hash FROM users WHERE id = ?").bind(id).first<UserRow>();
export const getUserByEmail = (env: Env, email: string) => env.DB.prepare("SELECT id, email, password_hash FROM users WHERE email = ?").bind(email).first<UserRow>();

/** Behind Cloudflare Access there is no sign-up: the owner's row is made on first use so inboxes have something to belong to. */
export async function ensureOwnerRow(env: Env): Promise<string> {
  const row = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(OWNER_ID).first();
  if (!row) {
    // INSERT OR IGNORE so concurrent first requests converge on one row.
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, email, created_at) VALUES (?, ?, ?)")
      .bind(OWNER_ID, normalizeEmail(env.ADMIN_EMAIL) ?? "admin@localhost", Date.now())
      .run();
  }
  return OWNER_ID;
}

/**
 * Creates the owner account. One statement, so of two simultaneous sign-ups only one wins; false when the instance already
 * has an owner. A row without a password (made behind Access, or reset by hand) can be claimed.
 */
export async function claimOwner(env: Env, email: string, passwordHash: string): Promise<boolean> {
  const res = await env.DB.prepare(
    `INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET email = excluded.email, password_hash = excluded.password_hash WHERE users.password_hash IS NULL`,
  )
    .bind(OWNER_ID, email, passwordHash, Date.now())
    .run();
  return res.meta.changes === 1;
}

export const setPassword = (env: Env, id: string, passwordHash: string) =>
  env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(passwordHash, id).run();

// ---- invites (cloud mode) ------------------------------------------------------------------

export interface Invite {
  id: string;
  email: string;
  created_at: number;
  expires_at: number;
}

export const listInvites = async (env: Env) =>
  (await env.DB.prepare("SELECT id, email, created_at, expires_at FROM invites WHERE expires_at > ? ORDER BY created_at DESC").bind(Date.now()).all<Invite>()).results;

/** The token is returned once and only its hash is kept. A new invite for the same address replaces the old one. */
export async function createInvite(env: Env, email: string): Promise<{ invite: Invite; token: string }> {
  const token = randomToken(32);
  const now = Date.now();
  const invite: Invite = { id: `ivt_${crypto.randomUUID().replace(/-/g, "")}`, email, created_at: now, expires_at: now + INVITE_TTL_MS };
  await env.DB.batch([
    env.DB.prepare("DELETE FROM invites WHERE email = ? OR expires_at <= ?").bind(email, now),
    env.DB.prepare("INSERT INTO invites (id, email, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(invite.id, email, await sha256Hex(token), invite.created_at, invite.expires_at),
  ]);
  return { invite, token };
}

export const revokeInvite = (env: Env, id: string) => env.DB.prepare("DELETE FROM invites WHERE id = ?").bind(id).run();

/** Uses up an invite and creates its account, atomically. Null when the invite is wrong, used, expired or for someone else. */
export async function acceptInvite(env: Env, token: string, email: string, passwordHash: string): Promise<UserRow | null> {
  const id = `usr_${crypto.randomUUID().replace(/-/g, "")}`;
  const hash = await sha256Hex(token);
  const now = Date.now();
  const [created] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, email, password_hash, created_at)
       SELECT ?, email, ?, ? FROM invites WHERE token_hash = ? AND email = ? AND expires_at > ?
       ON CONFLICT(email) DO NOTHING`,
    ).bind(id, passwordHash, now, hash, email, now),
    env.DB.prepare("DELETE FROM invites WHERE token_hash = ? AND EXISTS (SELECT 1 FROM users WHERE id = ?)").bind(hash, id),
  ]);
  return created.meta.changes === 1 ? { id, email, password_hash: passwordHash } : null;
}
