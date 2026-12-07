import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchema, migrate } from "../worker/schema";
import { sqliteD1 } from "./helpers/d1";

const v10 = readFileSync(join(process.cwd(), "test/fixtures/schema-v10.sql"), "utf8");

const tables = (raw: ReturnType<typeof sqliteD1>["raw"]) =>
  (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
const columns = (raw: ReturnType<typeof sqliteD1>["raw"], table: string) =>
  (raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name).sort();
const version = (raw: ReturnType<typeof sqliteD1>["raw"]) =>
  (raw.prepare("SELECT value FROM settings WHERE key = 'schema_version'").get() as { value: string }).value;

const TABLES = ["destinations", "inbox_messages", "inboxes", "invites", "message_replies", "rate_counters", "settings", "users"];

describe("schema", () => {
  it("creates one inbox and message model on an empty database, and can run again", async () => {
    const { d1, raw } = sqliteD1();
    await migrate(d1);
    await createSchema(d1);
    await migrate(d1);
    expect(tables(raw)).toEqual(TABLES);
    expect(version(raw)).toBe("12");
  });

  it("upgrades a development database: accounts and inboxes stay, the old form tables go", async () => {
    const { d1, raw } = sqliteD1();
    raw.exec(v10);
    raw.exec("INSERT INTO settings VALUES ('schema_version', '10', 1), ('instance_secret', 'keep-me', 1)");
    raw.exec("INSERT INTO users (id, email, password_hash, created_at) VALUES ('usr_admin', 'o@example.com', 'hash', 1)");
    raw.exec("INSERT INTO inboxes (id, user_id, slug, name, ingest_key_hash, agent_key_hash, created_at) VALUES ('inb_1', 'usr_admin', 's', 'Kept', 'i', 'a', 1)");
    raw.exec("INSERT INTO inbox_messages (id, inbox_id, content_type, payload, created_at, updated_at) VALUES ('msg_1', 'inb_1', 'text', 'hello', 1, 1)");
    raw.exec("INSERT INTO mappings (id, slug, name, mode, sender_email, sender_domain, receiver_email, verified_at, created_at, updated_at) VALUES ('m', 'f', 'Form', 'server', '', '', '', 0, 1, 1)");
    raw.exec("INSERT INTO api_keys (id, mapping_id, name, prefix, key_hash, created_at) VALUES ('k', 'm', 'k', 'p', 'h', 1)");
    raw.exec("INSERT INTO destinations (id, mapping_id, type, name, summary, config, created_at) VALUES ('d', 'm', 'ntfy', 'n', 's', 'c', 1)");

    await migrate(d1);

    expect(tables(raw)).toEqual(TABLES);
    expect(version(raw)).toBe("12");
    expect(raw.prepare("SELECT value FROM settings WHERE key = 'instance_secret'").get()).toMatchObject({ value: "keep-me" });
    expect(raw.prepare("SELECT email, password_hash FROM users").get()).toMatchObject({ email: "o@example.com", password_hash: "hash" });
    expect(raw.prepare("SELECT name, honeypot_field, email_enabled, retention_days FROM inboxes").get()).toMatchObject({
      name: "Kept", honeypot_field: "_gotcha", email_enabled: 0, retention_days: null,
    });
    expect(raw.prepare("SELECT payload FROM inbox_messages").get()).toMatchObject({ payload: "hello" });

    // An upgraded database has the same shape as a new one.
    const fresh = sqliteD1();
    await migrate(fresh.d1);
    for (const t of TABLES) expect(columns(raw, t), t).toEqual(columns(fresh.raw, t));
  });

  it("adds the key copies to a version 11 database without losing anything", async () => {
    const { d1, raw } = sqliteD1();
    await migrate(d1);
    for (const column of ["ingest_key_sealed", "agent_key_sealed"]) raw.exec(`ALTER TABLE inboxes DROP COLUMN ${column}`);
    raw.exec("ALTER TABLE users DROP COLUMN master_key_sealed");
    raw.exec("UPDATE settings SET value = '11' WHERE key = 'schema_version'");
    raw.exec("INSERT INTO users (id, email, created_at) VALUES ('u', 'o@example.com', 1)");
    raw.exec("INSERT INTO inboxes (id, user_id, slug, name, ingest_key_hash, agent_key_hash, created_at) VALUES ('inb_1', 'u', 's', 'Kept', 'i', 'a', 1)");
    raw.exec("INSERT INTO inbox_messages (id, inbox_id, content_type, payload, created_at, updated_at) VALUES ('msg_1', 'inb_1', 'text', 'hello', 1, 1)");
    raw.exec("INSERT INTO destinations (id, inbox_id, type, name, summary, config, created_at) VALUES ('d', 'inb_1', 'ntfy', 'n', 's', 'c', 1)");

    await migrate(d1);

    expect(version(raw)).toBe("12");
    for (const table of ["users", "inboxes", "inbox_messages", "destinations"]) {
      expect(raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get(), table).toMatchObject({ n: 1 });
    }
    expect(columns(raw, "inboxes")).toContain("agent_key_sealed");
    expect(columns(raw, "users")).toContain("master_key_sealed");
  });
});
