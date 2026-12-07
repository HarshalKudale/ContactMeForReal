import { Hono } from "hono";
import type { Env } from "./env";
import { admin } from "./routes/admin";
import { inboxRoutes, messageRoutes } from "./routes/agent-inbox";
import { authRoutes } from "./routes/auth";
import { ingest } from "./routes/ingest";
import { readApi } from "./routes/read";
import { retentionPurge } from "./maintenance";
import { handleMcp } from "./mcp";
import { QueueError } from "./queue";
import { ensureSchema } from "./schema";

const app = new Hono<{ Bindings: Env }>();

app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  c.res.headers.set("Referrer-Policy", "no-referrer");
  const path = new URL(c.req.url).pathname;
  if (path.startsWith("/api/") || path === "/mcp") c.res.headers.set("Cache-Control", "no-store");
});

app.route("/api/admin", admin);
app.route("/api/auth", authRoutes);
app.route("/api/inboxes", inboxRoutes);
app.route("/api/messages", messageRoutes);
app.all("/mcp", handleMcp);
app.route("/v1", ingest);
app.route("/v1/inbox", readApi);

app.get("/v1/health", (c) => c.json({ ok: true }));
app.notFound((c) => c.json({ ok: false, error: { code: "not_found", message: "Not found" } }, 404));
app.onError((e, c) => {
  if (e instanceof QueueError) return c.json({ ok: false, error: { code: e.code, message: e.message, field: e.field } }, e.status);
  console.error("unhandled", e);
  return c.json({ ok: false, error: { code: "internal", message: "Internal error" } }, 500);
});

// `assets.run_worker_first` is `true` (the array form needs a newer Wrangler than the Deploy to
// Cloudflare flow parses), so every request lands here: API paths go to Hono, the rest to the SPA.
function isApiPath(pathname: string): boolean {
  return pathname.startsWith("/api/") || pathname.startsWith("/v1/") || pathname === "/mcp";
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    if (!isApiPath(new URL(request.url).pathname)) return env.ASSETS.fetch(request);
    try {
      await ensureSchema(env);
    } catch (e) {
      console.error("schema setup failed", e);
      return Response.json({ ok: false, error: { code: "database_unavailable", message: "The database is not ready. Check the D1 binding named DB." } }, { status: 503 });
    }
    return app.fetch(request, env, ctx);
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    await ensureSchema(env);
    ctx.waitUntil(retentionPurge(env));
  },
} satisfies ExportedHandler<Env>;
