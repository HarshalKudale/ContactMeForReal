import { beforeEach, describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/env";
import { migrate } from "../worker/schema";
import { sqliteD1 } from "./helpers/d1";

const ORIGIN = "https://mail.test";
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

let env: Env;
let cookie: string;
let master: string;
let a: Box;
interface Box { id: string; slug: string; agent: string; ingest: string }

const http = (path: string, init: RequestInit) => worker.fetch(new Request(ORIGIN + path, init) as never, env, ctx);
const admin = async (method: string, path: string, body?: object) =>
  (await http(path, { method, headers: { Cookie: cookie }, body: body && JSON.stringify(body) })).json() as Promise<any>;

async function rpc(key: string | null, method: string, params: object = {}, headers: Record<string, string> = {}) {
  const res = await http("/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

/** Calls a tool and returns what it returned, or the refusal text. */
async function tool(key: string, name: string, args: object = {}) {
  const { body } = await rpc(key, "tools/call", { name, arguments: args });
  return body.result.isError ? { refused: body.result.content[0].text as string } : body.result.structuredContent;
}

beforeEach(async () => {
  const db = sqliteD1();
  env = { DB: db.d1, ASSETS: {}, EMAIL: {} } as unknown as Env;
  await migrate(db.d1);
  const setup = await http("/api/auth/setup", { method: "POST", body: JSON.stringify({ email: "owner@example.com", password: "correct horse battery" }) });
  cookie = (setup.headers.get("Set-Cookie") ?? "").split(";")[0];
  const make = async (name: string): Promise<Box> => {
    const r = await admin("POST", "/api/inboxes", { name });
    return { id: r.inbox.id, slug: r.inbox.slug, agent: r.agent_key, ingest: r.ingest_key };
  };
  a = await make("alpha");
  await make("beta");
  master = (await admin("POST", "/api/auth/master-key")).key;
});

describe("mcp transport", () => {
  it("speaks the initialize handshake of older clients", async () => {
    const init = await rpc(a.agent, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(init.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mailless-agent-inbox" } });
    expect((await rpc(a.agent, "initialize", { protocolVersion: "1999-01-01" })).body.result.protocolVersion).toBe("2025-11-25");
    const note = await http("/mcp", { method: "POST", headers: { Authorization: `Bearer ${a.agent}` }, body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' });
    expect(note.status).toBe(202);
    const list = await rpc(a.agent, "tools/list");
    expect(list.body.result.tools.map((t: { name: string }) => t.name)).toEqual(
      ["list_inboxes", "list_messages", "get_message", "claim_next_message", "reply_to_message", "ack_message", "nack_message", "send_message"],
    );
    expect(list.body.result.resultType).toBeUndefined();
  });

  it("speaks the stateless 2026-07-28 revision and checks its headers", async () => {
    const meta = { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } };
    const headers = (method: string, extra: Record<string, string> = {}) => ({ "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...extra });
    const discover = await rpc(master, "server/discover", meta, headers("server/discover"));
    expect(discover.body.result).toMatchObject({ resultType: "complete", supportedVersions: ["2026-07-28"], cacheScope: "private" });
    const call = await rpc(master, "tools/call", { ...meta, name: "list_inboxes", arguments: {} }, headers("tools/call", { "Mcp-Name": "list_inboxes" }));
    expect(call.body.result).toMatchObject({ resultType: "complete", isError: false });
    expect((await rpc(master, "tools/list", meta, headers("tools/call"))).body.error.code).toBe(-32020);
    const old = { _meta: { "io.modelcontextprotocol/protocolVersion": "2027-01-01" } };
    expect((await rpc(master, "tools/list", old)).body.error).toMatchObject({ code: -32022, data: { supported: ["2026-07-28"] } });
    const unknown = await rpc(master, "nope/nope", meta, headers("nope/nope"));
    expect([unknown.status, unknown.body.error.code]).toEqual([404, -32601]);
  });

  it("refuses no key, an ingest key, a revoked master key, another origin and GET", async () => {
    expect((await rpc(null, "tools/list")).status).toBe(401);
    expect((await rpc("cmfr_wrong", "tools/list")).status).toBe(401);
    expect((await rpc(a.ingest, "tools/list")).status).toBe(403);
    expect((await rpc(a.agent, "tools/list", {}, { Origin: "https://evil.test" })).status).toBe(403);
    expect((await http("/mcp", { method: "GET", headers: { Authorization: `Bearer ${a.agent}` } })).status).toBe(405);
    await admin("DELETE", "/api/auth/master-key");
    expect((await rpc(master, "tools/list")).status).toBe(401);
  });
});

describe("mcp tools", () => {
  it("runs a message from send to ack, with a reply", async () => {
    const sent = await tool(master, "send_message", { inbox_slug: "alpha", payload: "# Handoff\nPlease check", source: "planner" });
    expect(sent.title).toBe("Handoff");
    expect((await tool(master, "list_inboxes")).inboxes).toEqual([
      expect.objectContaining({ slug: "alpha", unread_count: 1 }),
      expect.objectContaining({ slug: "beta", unread_count: 0 }),
    ]);
    const claimed = await tool(a.agent, "claim_next_message", { inbox_slug: "alpha", worker_id: "w1" });
    expect(claimed.message).toMatchObject({ id: sent.id, content_type: "markdown", status: "claimed" });
    expect((await tool(a.agent, "claim_next_message", { inbox_slug: "alpha", worker_id: "w2" })).message).toBeNull();
    expect((await tool(a.agent, "reply_to_message", { message_id: sent.id, body: "On it", sender_name: "w1" })).reply.sender_type).toBe("agent");
    expect((await tool(a.agent, "ack_message", { message_id: sent.id, worker_id: "w2" })).refused).toContain("isn't claimed by");
    expect((await tool(a.agent, "ack_message", { message_id: sent.id, worker_id: "w1", result: "checked" })).message.status).toBe("done");
    const full = await tool(a.agent, "get_message", { message_id: sent.id });
    expect(full.message.replies).toHaveLength(1);
  });

  it("nacks, shortens payloads when peeking, and sends objects as JSON", async () => {
    const sent = await tool(a.agent, "send_message", { inbox_slug: "alpha", payload: { event: "x", blob: "y".repeat(1000) } });
    const [peek] = (await tool(a.agent, "list_messages", { inbox_slug: "alpha" })).messages;
    expect(peek.preview.length).toBe(301);
    expect(peek.payload).toBeUndefined();
    expect(peek.content_type).toBe("json");
    await tool(a.agent, "claim_next_message", { inbox_slug: "alpha", worker_id: "w" });
    expect((await tool(a.agent, "nack_message", { message_id: sent.id, requeue: false, reason: "no" })).message.status).toBe("failed");
    expect((await tool(a.agent, "nack_message", { message_id: sent.id })).refused).toContain("requeue");
  });

  it("keeps a single-inbox key to its own inbox", async () => {
    const other = await tool(master, "send_message", { inbox_slug: "beta", payload: "secret" });
    expect((await tool(a.agent, "list_inboxes")).inboxes.map((i: { slug: string }) => i.slug)).toEqual(["alpha"]);
    for (const [name, args] of [
      ["list_messages", { inbox_slug: "beta" }],
      ["claim_next_message", { inbox_slug: "beta", worker_id: "w" }],
      ["send_message", { inbox_slug: "beta", payload: "x" }],
      ["get_message", { message_id: other.id }],
      ["reply_to_message", { message_id: other.id, body: "x", sender_name: "x" }],
      ["ack_message", { message_id: other.id }],
      ["nack_message", { message_id: other.id, requeue: true }],
    ] as const) {
      expect((await tool(a.agent, name, args)).refused, name).toBeTruthy();
    }
    expect((await rpc(a.agent, "tools/call", { name: "drop_tables" })).body.error.code).toBe(-32602);
  });
});
