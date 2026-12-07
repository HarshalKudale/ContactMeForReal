import type { Env } from "./env";

/**
 * Self-hosted mode has exactly one user: whoever holds the dashboard session (password or Cloudflare Access). Their
 * `users` row exists so that inboxes are scoped by `user_id` from the start. The password hash stays in `settings`.
 */
const ADMIN_USER_ID = "usr_admin";

export async function adminUserId(env: Env): Promise<string> {
  const row = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(ADMIN_USER_ID).first();
  if (!row) {
    // INSERT OR IGNORE so concurrent first requests converge on one row.
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, email, created_at) VALUES (?, ?, ?)")
      .bind(ADMIN_USER_ID, env.ADMIN_EMAIL?.trim().toLowerCase() || "admin@localhost", Date.now())
      .run();
  }
  return ADMIN_USER_ID;
}
