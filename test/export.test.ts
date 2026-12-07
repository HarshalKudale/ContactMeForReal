import { describe, expect, it } from "vitest";
import { buildCsv, buildJson, safeCell, type ExportRow } from "../src/lib/csv";

const row = (over: Partial<ExportRow>): ExportRow => ({
  id: "1", inbox_name: "Support", created_at: 0, updated_at: 0, status: "unread", source: null, title: "t", content_type: "json", payload: "{}", result: null, replies: "[]", ...over,
});

describe("CSV and JSON export", () => {
  it("neutralises formulas typed by strangers", () => {
    expect(safeCell('=HYPERLINK("http://evil")')).toBe("'=HYPERLINK(\"http://evil\")");
    for (const v of ["+1", "-2", "@x", "\tx", "\rx"]) expect(safeCell(v).startsWith("'")).toBe(true);
    expect(safeCell("hello")).toBe("hello");
    const csv = buildCsv([row({ payload: JSON.stringify({ name: "=cmd|' /C calc'!A0" }) })]);
    expect(csv).toContain("'=cmd|' /C calc'!A0");
    expect(csv).not.toMatch(/,=cmd/);
  });

  it("has one column per field seen, quotes commas and newlines, and starts with a BOM", () => {
    const csv = buildCsv([
      row({ id: "a", payload: JSON.stringify({ name: "Ada, L.", message: "line1\nline2" }) }),
      row({ id: "b", content_type: "markdown", payload: "# Report" }),
      row({ id: "c", payload: JSON.stringify({ name: "Bob", nested: { ok: true } }) }),
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split("\r\n")[0]).toBe("received_at,updated_at,inbox,status,source,title,result,replies,id,name,message,nested");
    expect(csv).toContain('"Ada, L."');
    expect(csv).toContain('"line1\nline2"');
    expect(csv).toContain('"{""ok"":true}"');
  });

  it("keeps a field named like a fixed column apart, and includes replies", () => {
    const replies = JSON.stringify([{ from: "Bot", type: "agent", body: "done", at: 0 }]);
    const csv = buildCsv([row({ title: "real", payload: JSON.stringify({ title: "typed by sender" }), replies })]);
    expect(csv.split("\r\n")[0]).toContain("field:title");
    expect(csv).toContain("Bot: done");
    const json = JSON.parse(buildJson([row({ payload: '{"a":1}', replies })]));
    expect(json.messages[0]).toMatchObject({ payload: { a: 1 }, replies: [{ from: "Bot", body: "done", at: "1970-01-01T00:00:00.000Z" }] });
  });
});
