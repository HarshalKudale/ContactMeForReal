import { describe, expect, it } from "vitest";
import { parseMappingInput, type InternalMapping } from "../worker/mappings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const body = {
  name: "Contact form", mode: "browser", sender_email: "contact@example.com", receiver_email: "me@example.com",
  allowed_origins: ["https://example.com"],
};

describe("form address (public URL id)", () => {
  it("is a random UUID made on creation, whatever the request says", () => {
    const a = parseMappingInput({ ...body, slug: "contact-form" });
    const b = parseMappingInput(body);
    expect(a.slug).toMatch(UUID);
    expect(b.slug).toMatch(UUID);
    expect(a.slug).not.toBe(b.slug);
  });

  it("can't be changed by an edit", () => {
    const created = parseMappingInput(body);
    const existing = { ...created, id: "m1", status: "active", verified_at: 1 } as unknown as InternalMapping;
    const edited = parseMappingInput({ ...body, name: "Renamed", slug: "something-else" }, existing);
    expect(edited.name).toBe("Renamed");
    expect(edited.slug).toBe(created.slug);
  });
});
