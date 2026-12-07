import { describe, expect, it } from "vitest";
import { previewOf, reconcile } from "../src/lib/message-queue";
import type { AgentMessage } from "../shared/types";

const msg = (id: string, status: AgentMessage["status"], updated_at: number) => ({ id, status, updated_at }) as AgentMessage;
const counts = { unread: 9, claimed: 0, failed: 0, done: 500 };

describe("board columns", () => {
  it("keeps a moved message only where its newest copy is, and counts the cards", () => {
    const out = reconcile({ unread: [msg("a", "unread", 1), msg("b", "unread", 1)], claimed: [msg("a", "claimed", 2)] }, counts, 100);
    expect(out.columns.unread.map((m) => m.id)).toEqual(["b"]);
    expect(out.columns.claimed.map((m) => m.id)).toEqual(["a"]);
    expect(out.counts).toEqual({ unread: 1, claimed: 1, failed: 0, done: 500 });
  });

  it("trusts the server's count for a column that was cut off", () => {
    expect(reconcile({ done: [msg("a", "done", 1), msg("b", "done", 1)] }, counts, 2).counts.done).toBe(500);
  });
});

describe("list preview", () => {
  it("reads as text rather than source", () => {
    expect(previewOf({ content_type: "json", title: "Refund", payload: '{"title":"Refund","amount":42,"tags":["a"]}' })).toBe('amount: 42 · tags: ["a"]');
    expect(previewOf({ content_type: "markdown", title: "Report", payload: "# Report\n\n- all **good** `now`" })).toBe("all good now");
    expect(previewOf({ content_type: "text", title: "x", payload: "line\n\ntwo" })).toBe("line two");
    expect(previewOf({ content_type: "json", title: "n", payload: "[1,2]" })).toBe("[1,2]");
  });
});
