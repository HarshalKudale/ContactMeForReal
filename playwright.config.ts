import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests against real local Workers (`wrangler dev`) with throwaway databases under `.wrangler/`, wiped on every
 * run: one self-hosted and one in cloud mode. A small "sink" server stands in for webhook receivers, and every outside API
 * base is pointed at it so a run can't reach Cloudflare, Resend or anyone's webhook, even with real tokens in `.dev.vars`.
 */
const PORT = 8799;
const CLOUD_PORT = 8797;
const SINK = 8798;
const fake = `http://127.0.0.1:${SINK}`;

// `--var` beats `.dev.vars`, so local settings (a different APP_MODE, Access) don't change what is being tested.
const worker = (port: number, dir: string, mode: "selfhosted" | "cloud") =>
  `rm -rf ${dir} && npx wrangler dev --port ${port} --persist-to ${dir} --var APP_MODE:${mode} --var ADMIN_EMAIL: --var ACCESS_TEAM_DOMAIN: --var ACCESS_AUD:` +
  ` --var NOTIFY_API_BASE:${fake} --var CF_API_BASE:${fake} --var RESEND_API_BASE:${fake}`;

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  // Started in this order, each once the one before is up, so the build runs once.
  webServer: [
    { command: `node e2e/sink.mjs ${SINK}`, url: `${fake}/_requests` },
    { command: `npm run build && ${worker(PORT, ".wrangler/e2e", "selfhosted")}`, url: `http://localhost:${PORT}/v1/health`, timeout: 120_000 },
    { command: worker(CLOUD_PORT, ".wrangler/e2e-cloud", "cloud"), url: `http://localhost:${CLOUD_PORT}/v1/health`, timeout: 120_000 },
  ],
});
