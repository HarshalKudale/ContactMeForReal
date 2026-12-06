import { Hono } from "hono";
import type { Env } from "./env";
import { admin } from "./routes/admin";
import { ingest } from "./routes/ingest";
import { purgeCounters } from "./ratelimit";

const app = new Hono<{ Bindings: Env }>();

app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  c.res.headers.set("Referrer-Policy", "no-referrer");
  if (new URL(c.req.url).pathname.startsWith("/api/")) c.res.headers.set("Cache-Control", "no-store");
});

app.route("/api/admin", admin);
app.route("/v1", ingest);

app.get("/v1/health", (c) => c.json({ ok: true }));
app.notFound((c) => c.json({ ok: false, error: { code: "not_found", message: "Not found" } }, 404));
app.onError((e, c) => {
  console.error("unhandled", e);
  return c.json({ ok: false, error: { code: "internal", message: "Internal error" } }, 500);
});

async function retentionPurge(env: Env): Promise<void> {
  const def = Number(env.DEFAULT_RETENTION_DAYS ?? 90) || 0;
  const now = Date.now();
  // Per-mapping overrides first, then the instance default for the rest.
  await env.DB.prepare(
    "DELETE FROM messages WHERE mapping_id IN (SELECT id FROM mappings WHERE retention_days IS NOT NULL AND retention_days > 0) " +
      "AND created_at < ? - (SELECT retention_days FROM mappings WHERE id = messages.mapping_id) * 86400000",
  ).bind(now).run();
  if (def > 0) {
    await env.DB.prepare(
      "DELETE FROM messages WHERE created_at < ? AND mapping_id IN (SELECT id FROM mappings WHERE retention_days IS NULL)",
    ).bind(now - def * 86400_000).run();
  }
  await env.DB.prepare("DELETE FROM email_tests WHERE created_at < ?").bind(now - 86400_000).run();
  await purgeCounters(env);
}

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(retentionPurge(env));
  },
} satisfies ExportedHandler<Env>;
