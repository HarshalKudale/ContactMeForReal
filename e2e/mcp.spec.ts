import { expect, test } from "@playwright/test";
import { makeInbox, signIn } from "./helpers";

test("mcp: an agent key drives a message from send to ack on the real Worker", async ({ request }) => {
  await signIn(request);
  const box = await makeInbox(request, `mcp ${Date.now()}`);
  const tool = async (name: string, args: object) => {
    const res = await request.post("/mcp", {
      headers: { Authorization: `Bearer ${box.agent}`, Accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    });
    expect(res.status()).toBe(200);
    const { result } = await res.json();
    expect(result.isError, result.content?.[0]?.text).toBe(false);
    return result.structuredContent;
  };
  const sent = await tool("send_message", { inbox_slug: box.slug, payload: "# From MCP" });
  const claimed = await tool("claim_next_message", { inbox_slug: box.slug, worker_id: "e2e" });
  expect(claimed.message.id).toBe(sent.id);
  expect((await tool("ack_message", { message_id: sent.id, worker_id: "e2e" })).message.status).toBe("done");
});
