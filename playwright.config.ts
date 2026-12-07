import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests against a real local Worker (`wrangler dev`) with a throwaway database in `.wrangler/e2e`, wiped on
 * every run. A small "sink" server stands in for webhook receivers, and every outside API base is pointed at it so a
 * run can't reach Cloudflare, Resend or anyone's webhook, even with real tokens in `.dev.vars`.
 */
const PORT = 8799;
const SINK = 8798;
const fake = `http://127.0.0.1:${SINK}`;

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  webServer: [
    { command: `node e2e/sink.mjs ${SINK}`, url: `${fake}/_requests` },
    {
      command: `rm -rf .wrangler/e2e && npm run build && npx wrangler dev --port ${PORT} --persist-to .wrangler/e2e --var NOTIFY_API_BASE:${fake} --var CF_API_BASE:${fake} --var RESEND_API_BASE:${fake}`,
      url: `http://localhost:${PORT}/v1/health`,
      timeout: 120_000,
    },
  ],
});
