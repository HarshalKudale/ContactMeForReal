import type { Env } from "./env";
import { purgeCounters } from "./ratelimit";
import { getDefaultRetention } from "./settings";

let lastCheck = 0;

/** Deletes records past their retention window. Safe to call often: it self-throttles to once per 12 h. */
export async function maybeRunMaintenance(env: Env): Promise<void> {
  const now = Date.now();
  if (now - lastCheck < 10 * 60_000) return;
  lastCheck = now;
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'last_maintenance'").first<{ value: string }>();
  if (row && now - Number(row.value) < 12 * 3600_000) return;
  // Claim the slot first so concurrent isolates don't all purge.
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('last_maintenance', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(String(now), now).run();
  await retentionPurge(env);
}

/**
 * Deletes finished messages (done or failed) once they are older than their inbox keeps them: its own setting, else the
 * instance default, where 0 means forever. Unread and claimed messages are work nobody has finished, so they stay.
 */
export async function retentionPurge(env: Env): Promise<void> {
  const def = await getDefaultRetention(env);
  const now = Date.now();
  await env.DB.prepare(
    `DELETE FROM inbox_messages WHERE status IN ('done','failed') AND EXISTS (
       SELECT 1 FROM inboxes i WHERE i.id = inbox_messages.inbox_id
         AND COALESCE(i.retention_days, ?) > 0 AND inbox_messages.updated_at < ? - COALESCE(i.retention_days, ?) * 86400000)`,
  ).bind(def, now, def).run();
  await env.DB.prepare("DELETE FROM invites WHERE expires_at < ?").bind(now).run();
  await purgeCounters(env);
}
