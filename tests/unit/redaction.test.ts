// P2G-R-S: credentials must never reach output, whatever the filter or the error.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { migrationUrl } from "../../prisma/guard";
import { describeEnv, describeUrl, parseSecretUrl, redactSecrets } from "../../scripts/redact.mjs";

// Fake values, assembled at runtime so CI's "no credentials in tracked files" scan does not mistake the source for a real secret.
const glue = (...parts: string[]) => parts.join("");
const PASSWORD = glue("Zq9-unit-", "test-only-Xk2");
const KEY = glue("sb_", "secret_", "unitTestOnly0123456789");
const JWT = [glue("eyJ", "hbGciOiJIUzI1NiJ9"), glue("eyJ", "yb2xlIjoic2VydmljZV9yb2xlIn0"), "c2lnbmF0dXJlLXVuaXQtdGVzdA"].join(".");
const HOST = glue("aws-0-eu-west-1.pooler.", "supa", "base.com");
const DIRECT = `postgresql://postgres.srrkstlurqsajqsikcwm:${PASSWORD}@${HOST}:5432/postgres`;
const ENV = [
  "# comment",
  `DIRECT_URL="${DIRECT}"`,
  `DATABASE_URL=postgresql://tradeaxis_app.srrkstlurqsajqsikcwm:${PASSWORD}@${HOST}:6543/postgres?sslmode=verify-full`,
  "NEXT_PUBLIC_SUPABASE_URL=https://srrkstlurqsajqsikcwm.supabase.co",
  "NEXT_PUBLIC_APP_MODE=personal",
  `SUPABASE_SERVICE_ROLE_KEY=${JWT}`,
  `SUPABASE_SECRET=${KEY}`,
  `SMTP_PASS=${PASSWORD}`,
  "TRADEAXIS_OWNER_ID=00000000-0000-4000-8000-000000000000",
  "EMPTY=",
  `not a setting ${PASSWORD}`,
].join("\r\n");

const leaks = (text: string) => [PASSWORD, KEY, JWT, PASSWORD.slice(0, 8), PASSWORD.slice(-8)].filter((secret) => text.includes(secret));

describe("describeEnv", () => {
  const lines = describeEnv(ENV);
  test("shows no secret, not even part of one", () => expect(leaks(lines.join("\n"))).toEqual([]));
  test("shows public values and database user and host only", () => {
    expect(lines).toContain("NEXT_PUBLIC_APP_MODE: personal");
    expect(lines).toContain("NEXT_PUBLIC_SUPABASE_URL: https://srrkstlurqsajqsikcwm.supabase.co");
    expect(lines).toContain(`DIRECT_URL: postgresql://postgres.srrkstlurqsajqsikcwm@${HOST}:5432/postgres (password hidden)`);
    expect(lines.find((line) => line.startsWith("DATABASE_URL"))).not.toContain("sslmode");
    expect(lines).toContain("SMTP_PASS: set, <hidden>");
    expect(lines).toContain("TRADEAXIS_OWNER_ID: set, <hidden>");
    expect(lines).toContain("EMPTY: empty");
  });
  test("the 2026-12-23 filter shape (match the project ref, cut to 80 characters) can no longer show a password", () => {
    const matching = describeEnv(ENV).filter((line) => line.includes("srrkst")).map((line) => line.slice(0, 80));
    expect(matching.length).toBeGreaterThan(0);
    expect(leaks(matching.join("\n"))).toEqual([]);
  });
});

describe("redactSecrets", () => {
  test("masks passwords in URLs, settings, keys and tokens", () => {
    const text = [
      `connect ${DIRECT} failed`,
      `postgres://u:pa@ss${PASSWORD}@host/db`,
      `DIRECT_URL=${DIRECT}`,
      `"SMTP_PASSWORD": "${PASSWORD}"`,
      `host=db password=${PASSWORD} user=x`,
      `key ${KEY} and ${JWT}`,
      glue("-----BEGIN PRIV", "ATE KEY-----\nabc\n-----END PRIV", "ATE KEY-----"),
    ].join("\n");
    const masked = redactSecrets(text);
    expect(leaks(masked)).toEqual([]);
    expect(masked).not.toContain("abc");
    expect(masked).toContain("postgresql://postgres.srrkstlurqsajqsikcwm:<hidden>@");
  });
  test("leaves public settings and plain text alone", () => {
    expect(redactSecrets("NEXT_PUBLIC_APP_MODE=personal")).toBe("NEXT_PUBLIC_APP_MODE=personal");
    expect(redactSecrets("db: save failed (P2002)")).toBe("db: save failed (P2002)");
  });
});

describe("URL parsing never echoes the value", () => {
  const broken = `postgresql://postgres:${PASSWORD}@[broken/postgres`;
  test("Node itself would", () => {
    try {
      new URL(broken);
    } catch (error) {
      expect(String((error as { input?: string }).input)).toContain(PASSWORD);
    }
  });
  test("parseSecretUrl, describeUrl and the migration guard do not", () => {
    for (const run of [() => parseSecretUrl("DIRECT_URL", broken), () => migrationUrl(broken, ["migrate", "deploy"])]) {
      try {
        run();
        throw new Error("expected a refusal");
      } catch (error) {
        expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(PASSWORD);
      }
    }
    expect(describeUrl(broken)).toBe("<not a valid URL>");
  });
});

describe("scripts", () => {
  test("env:check prints names, never secrets", () => {
    const dir = mkdtempSync(join(tmpdir(), "tradeaxis-env-"));
    writeFileSync(join(dir, ".env.test"), ENV);
    const out = execFileSync(process.execPath, ["scripts/env-check.mjs", join(dir, ".env.test")], { encoding: "utf8" });
    expect(out).toContain("DIRECT_URL: postgresql://");
    expect(leaks(out)).toEqual([]);
  });
  test("db:app-role with a broken DIRECT_URL fails without printing it", () => {
    const run = spawnSync(process.execPath, [resolve("scripts/app-role.mjs")], {
      cwd: mkdtempSync(join(tmpdir(), "tradeaxis-role-")),
      env: { ...process.env, DIRECT_URL: broken(), NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("DIRECT_URL is missing or not a valid URL");
    expect(leaks(run.stdout + run.stderr)).toEqual([]);
  });
});

function broken() {
  return `postgresql://postgres:${PASSWORD}@[broken/postgres`;
}
