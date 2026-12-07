import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "../src/lib/markdown";

const links = (source: string) => JSON.stringify(parseMarkdown(source)).match(/"href":"[^"]*"/g) ?? [];

describe("markdown", () => {
  it("reads the blocks agents actually write", () => {
    const blocks = parseMarkdown("# Report\n\nAll **good** and `fast`.\nSecond line\n\n- one\n  - nested\n\n1. first\n\n> quoted\n\n```\n<b>raw</b>\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n---");
    expect(blocks.map((b) => b.type)).toEqual(["heading", "paragraph", "list", "list", "quote", "code", "table", "rule"]);
    expect(blocks[1]).toMatchObject({ children: [{ text: "All " }, { type: "strong" }, { text: " and " }, { type: "code", text: "fast" }, { text: "." }, { type: "br" }, { text: "Second line" }] });
    expect(blocks[2]).toMatchObject({ ordered: false, items: [{ depth: 0 }, { depth: 1 }] });
    expect(blocks[5]).toEqual({ type: "code", text: "<b>raw</b>" });
  });

  it("only links to http(s), and turns images into links", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "vbscript:x", " JaVaScRiPt:alert(1)", "//evil.test", "/relative"]) {
      expect(safeHref(bad), bad).toBeNull();
      expect(links(`[x](${bad})`), bad).toEqual([]);
    }
    expect(links("[ok](https://a.test/x) ![img](https://a.test/p.png) see https://b.test/y.")).toEqual(['"href":"https://a.test/x"', '"href":"https://a.test/p.png"', '"href":"https://b.test/y"']);
  });

  it("leaves HTML and snake_case as text", () => {
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([{ type: "text", text: "<img src=x onerror=alert(1)>" }]);
    expect(parseInline("my_var_name and 2 * 3 * 4")).toEqual([{ type: "text", text: "my_var_name and 2 * 3 * 4" }]);
  });

  it("stays quick on hostile input", () => {
    const started = Date.now();
    for (const source of ["[".repeat(60_000), "**a".repeat(20_000), "_ ".repeat(30_000), "`".repeat(60_000), ">".repeat(60_000), "[](".repeat(20_000), "*".repeat(60_000)]) parseMarkdown(source);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
