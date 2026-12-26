import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanCode, isPublicPath, LINK_NOTICES, linkProblem, passwordError } from "@/lib/auth";
import * as dates from "@/lib/dates";
import { memoryRepository } from "@/lib/storage/workspace-repository";
import { viewerFrom } from "@/server/session";

const OWNER = "6d1f3c1e-7f0a-4a55-9b57-0d6b3f0c1a11";
const NOW = 1_800_000_000;
const claims = { sub: OWNER, role: "authenticated", iss: "https://abc.supabase.co/auth/v1", email: "a@example.com", amr: [{ method: "password", timestamp: NOW }] };

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
  vi.stubEnv("DATABASE_URL", "postgresql://tradeaxis_app.abc:pw@pooler.supabase.com:6543/postgres?sslmode=verify-full");
  vi.stubEnv("TRADEAXIS_OWNER_ID", OWNER);
});
afterEach(() => vi.unstubAllEnvs());

describe("accepted sessions", () => {
  test("the owner's, and nobody else's", () => {
    expect(viewerFrom(claims, NOW)).toEqual({ sub: OWNER, email: "a@example.com", provedMailbox: false, secondFactor: false });
    expect(viewerFrom(undefined)).toBeNull();
    for (const wrong of [
      { sub: "0d6b3f0c-7f0a-4a55-9b57-6d1f3c1e1a11" }, { sub: undefined }, { role: "anon" }, { role: "service_role" }, { is_anonymous: true },
      { iss: "https://other.supabase.co/auth/v1" },
    ]) expect(viewerFrom({ ...claims, ...wrong }, NOW), JSON.stringify(wrong)).toBeNull();
  });

  test("only a recent emailed message allows a new password", () => {
    const proved = (method: string, age: number) => viewerFrom({ ...claims, amr: [{ method, timestamp: NOW - age }] }, NOW)!.provedMailbox;
    expect(proved("recovery", 60)).toBe(true);
    expect(proved("otp", 60)).toBe(true);
    expect(proved("password", 0)).toBe(false);
    expect(proved("recovery", 3600)).toBe(false);
    expect(viewerFrom({ ...claims, amr: undefined }, NOW)!.provedMailbox).toBe(false);
  });
});

test("only the sign-in pages are open to visitors", () => {
  for (const path of ["/login", "/login/code", "/forgot-password", "/auth/callback", "/auth/recovery", "/register", "/auth/confirm"]) expect(isPublicPath(path)).toBe(true);
  for (const path of ["/", "/journal/1", "/reset-password", "/login/", "/login/other", "/loginx", "//login"]) expect(isPublicPath(path)).toBe(false);
});

test("a refused link says what to do", () => {
  expect(LINK_NOTICES[linkProblem("pkce_code_verifier_not_found")]).toContain("same browser");
  expect(LINK_NOTICES[linkProblem("bad_code_verifier")]).toContain("same browser");
  for (const code of ["flow_state_not_found", "flow_state_expired", undefined]) expect(LINK_NOTICES[linkProblem(code)]).toContain("expired");
});

test("a code can be typed or pasted", () => {
  expect(cleanCode(" 123 456\n")).toBe("123456");
  expect(cleanCode("12-34a5678")).toBe("123456");
});

test("passwords are long enough, not cut off and repeated", () => {
  expect(passwordError("short", "short")).toContain("12");
  expect(passwordError("é".repeat(40), "é".repeat(40))).toContain("72");
  expect(passwordError("long enough 1", "long enough 2")).toContain("match");
  expect(passwordError("long enough 1", "long enough 1")).toBe("");
});

test("a personal workspace uses the current day in Manila", () => {
  expect(dates.manilaToday(new Date("2026-12-21T16:30:00Z"))).toBe("2026-12-22");
  dates.setToday("2027-02-28");
  expect([dates.DEMO_TODAY, dates.DEMO_MONTH, dates.DEMO_MONTH_START, dates.DEMO_MONTH_END, dates.DEMO_WEEK_START]).toEqual([
    "2027-02-28", "2027-02", "2027-02-01", "2027-02-28", "2027-02-22",
  ]);
});

test("personal records are never written to the browser", () => {
  expect(memoryRepository.load()).toEqual({ records: {}, available: false });
  expect(memoryRepository.save({ accounts: [] })).toBe(false);
});
