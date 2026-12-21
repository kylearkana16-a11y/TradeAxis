import { describe, expect, test } from "vitest";
import { readServerEnv } from "@/server/env";
import { migrationUrl, OFFICIAL_PROJECT } from "../../prisma/guard";

const remote = `postgresql://postgres.${OFFICIAL_PROJECT}:pw@pooler.supabase.com:5432/postgres`;

describe("migration guard", () => {
  test("only additive commands reach the official project", () => {
    expect(migrationUrl(remote, ["migrate", "deploy"])).toContain("schema=app");
    expect(migrationUrl(remote, ["migrate", "status"])).toContain("schema=app");
    const refused = ["migrate reset", "migrate reset --force", "--force migrate reset", "migrate dev", "migrate resolve", "db push", "db execute"];
    for (const command of refused) expect(() => migrationUrl(remote, command.split(" ")), command).toThrow("local database");
  });

  test("refuses another project and the transaction pooler, and allows every command locally", () => {
    expect(() => migrationUrl("postgresql://postgres:pw@db.other.supabase.co:5432/postgres", ["migrate", "deploy"])).toThrow("official");
    expect(() => migrationUrl(remote.replace("5432", "6543"), ["migrate", "deploy"])).toThrow("5432");
    expect(migrationUrl("postgresql://postgres:pw@127.0.0.1:54322/postgres", ["migrate", "dev"])).toContain("schema=app");
  });
});

describe("server settings", () => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
    DATABASE_URL: "postgresql://tradeaxis_app.abc:secret-pw@pooler.supabase.com:6543/postgres?sslmode=require",
  };

  test("accepts the restricted role of the same project", () => {
    expect(readServerEnv(env).supabaseUrl).toBe("https://abc.supabase.co");
  });

  test.each([
    ["DATABASE_URL", undefined, "missing"],
    ["DATABASE_URL", env.DATABASE_URL.replace("tradeaxis_app", "postgres"), "tradeaxis_app"],
    ["DATABASE_URL", env.DATABASE_URL.replace(".abc", ".other"), "different projects"],
    ["DATABASE_URL", env.DATABASE_URL.replace("?sslmode=require", ""), "sslmode"],
    ["DATABASE_URL", "postgresql://tradeaxis_app:secret-pw@127.0.0.1/postgres", "both"],
    ["NEXT_PUBLIC_SUPABASE_URL", "http://abc.supabase.co", "https"],
    ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_secret_x", "publishable"],
  ])("refuses a wrong %s without showing it (%#)", (name, value, message) => {
    const read = () => readServerEnv({ ...env, [name]: value });
    expect(read).toThrow(message);
    expect(read).not.toThrow("secret-pw");
  });
});
