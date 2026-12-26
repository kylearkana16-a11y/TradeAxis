import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { emailedLink, isEmail, passwordError } from "@/lib/auth";
import { CONSENTS, type ConsentRecord, isGranted, LAUNCH_CONSENTS, REQUIRED_CONSENTS } from "@/lib/consent";
import { deviceLabel } from "@/lib/device";
import { guideSteps, isTimeZone, type Me, parseProfile } from "@/lib/onboarding";
import { readServerEnv } from "@/server/env";
import { viewerFrom } from "@/server/session";

/* P2K.5: rules of public accounts that need no database. */

const OWNER = "6d1f3c1e-7f0a-4a55-9b57-0d6b3f0c1a11";
const OTHER = "0d6b3f0c-7f0a-4a55-9b57-6d1f3c1e1a11";
const env = (values: Record<string, string>) => Object.entries(values).forEach(([k, v]) => vi.stubEnv(k, v));
const OFFICIAL = { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co", DATABASE_URL: "postgresql://tradeaxis_app.abc:pw@pooler.supabase.com:6543/postgres?sslmode=verify-full" };
const LOCAL = { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", DATABASE_URL: "postgresql://tradeaxis_app:pw@127.0.0.1:54322/postgres" };
beforeEach(() => env({ NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x", TRADEAXIS_OWNER_ID: OWNER, APP_URL: "http://localhost:3000", TRADEAXIS_REGISTRATION: "", VERCEL: "", TRADEAXIS_TRUSTED_PROXY: "" }));
afterEach(() => vi.unstubAllEnvs());

describe("registration", () => {
  test("is closed unless it is opened, and only the exact word opens it", () => {
    env(LOCAL);
    for (const value of ["", "true", "1", "OPEN", " open"]) {
      vi.stubEnv("TRADEAXIS_REGISTRATION", value);
      expect(readServerEnv().registration, value).toBe(false);
    }
    vi.stubEnv("TRADEAXIS_REGISTRATION", "open");
    expect(readServerEnv().registration).toBe(true);
  });

  test("cannot open on the official project from this computer, without a trusted proxy or with draft legal texts", () => {
    env({ ...OFFICIAL, TRADEAXIS_REGISTRATION: "open" });
    expect(() => readServerEnv()).toThrow(/public APP_URL/);
    vi.stubEnv("APP_URL", "https://tradeaxis.example");
    expect(() => readServerEnv()).toThrow(/trusted proxy/);
    vi.stubEnv("VERCEL", "1");
    expect(LAUNCH_CONSENTS.some((d) => !CONSENTS[d].approved)).toBe(true);
    expect(() => readServerEnv()).toThrow(/approved legal texts/);
  });

  test("closed, only the owner has a session; open, every confirmed user has their own", () => {
    env(LOCAL);
    const claims = { sub: OTHER, role: "authenticated", iss: "http://127.0.0.1:54321/auth/v1", email: "b@example.com" };
    expect(viewerFrom(claims)).toBeNull();
    vi.stubEnv("TRADEAXIS_REGISTRATION", "open");
    expect(viewerFrom(claims)?.sub).toBe(OTHER);
    for (const wrong of [{ role: "anon" }, { is_anonymous: true }, { email: "" }, { sub: "x" }, { iss: "https://evil.example/auth/v1" }]) expect(viewerFrom({ ...claims, ...wrong }), JSON.stringify(wrong)).toBeNull();
  });
});

test("passwords that are guessed first are refused", () => {
  const problem = (p: string, email = "") => passwordError(p, p, email);
  for (const easy of ["password1234", "Password1234!", "aaaaaaaaaaaa", "123456789012", "qwertyuiop12", "tradeaxis2026", "abcdefghijkl"]) expect(problem(easy), easy).toMatch(/easy to guess/);
  expect(problem("marina12345", "marina@example.com")).not.toBe("");
  expect(problem("marina-marina1", "marina@example.com")).toBe("");
  expect(problem("violet harbor 12 lamp")).toBe("");
});

test("only an address of the expected shape is accepted, and only a link of the expected shape is used", () => {
  for (const good of ["a@example.com", "first.last+tag@mail.example.co"]) expect(isEmail(good), good).toBe(true);
  for (const bad of ["", "a", "a@b", "a b@example.com", "a@example.com,b@example.com", "<a@example.com>", `${"a".repeat(65)}@example.com`]) expect(isEmail(bad), bad).toBe(false);
  expect(emailedLink("signup", "a".repeat(56))).toEqual({ type: "signup", token: "a".repeat(56) });
  for (const [type, token] of [["invite", "a".repeat(56)], ["signup", "short"], ["signup", "a".repeat(20) + "&x=1"], ["email", undefined], [["email"], "a".repeat(56)]]) expect(emailedLink(type, token)).toBeNull();
});

describe("profile", () => {
  const input = { firstName: "", lastName: "", username: "", displayName: "", country: "", style: "", timezone: "", bio: "" };
  test("every field may be empty; text is cleaned", () => {
    expect(parseProfile(input)).toEqual({ value: { ...input, timezone: "Asia/Manila" } });
    expect(parseProfile({ ...input, firstName: "  Ana\u202e \n Maria ", username: "@Ana_1", bio: "one\r\ntwo\u0000" })).toMatchObject({ value: { firstName: "Ana Maria", username: "ana_1", bio: "one\ntwo" } });
  });
  test("a username is 3 to 20 plain characters and does not pass for TradeAxis", () => {
    for (const username of ["ab", "a".repeat(21), "a b c", "ána", "admin", "support", "tradeaxis_help"]) expect(parseProfile({ ...input, username }), username).toMatchObject({ field: "username" });
  });
  test("only real time zones", () => {
    expect(isTimeZone("Europe/London")).toBe(true);
    for (const zone of ["Mars/Base", "../etc", "", "+08:00"]) expect(isTimeZone(zone), zone).toBe(false);
    expect(parseProfile({ ...input, timezone: "Mars/Base" })).toMatchObject({ field: "timezone" });
  });
});

test("consents are separate, and only an answer to the current text counts", () => {
  expect(REQUIRED_CONSENTS).toEqual(["terms", "privacy", "processing"]);
  const line = (change: Partial<ConsentRecord>): ConsentRecord => ({ document: "terms", version: CONSENTS.terms.version, granted: true, recordedAt: "2026-12-26T00:00:00Z", ...change });
  expect(isGranted([line({})], "terms")).toBe(true);
  expect(isGranted([line({})], "marketing")).toBe(false);
  expect(isGranted([line({ version: "older" })], "terms")).toBe(false);
  expect(isGranted([line({ granted: false })], "terms")).toBe(false);
});

test("the guide ticks what is really saved", () => {
  const me: Me = { firstName: "", lastName: "", username: "", onboarding: "done", guideHidden: false, guideDone: [], consents: [], publicAccount: true };
  const done = (m: Me, workspace: unknown) => guideSteps(m, workspace as never).filter((s) => s.done).map((s) => s.id);
  expect(done(me, { accounts: [], trades: [] })).toEqual([]);
  expect(done({ ...me, firstName: "Ana", username: "ana", guideDone: ["explore"] }, { accounts: [{}], trades: [{}] })).toEqual(["profile", "account", "explore"]);
  const account = { connection: { method: "agent", lastSuccessAt: "2026-12-26T00:00:00Z", sync: { state: "connected" } } };
  expect(done(me, { accounts: [account], trades: [{}] })).toEqual(["account", "download", "connect", "trades"]);
});

test("a session is named after its browser, without keeping the rest", () => {
  expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0")).toBe("Edge on Windows");
  expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
  expect(deviceLabel("<script>")).toBe("Unknown browser");
});
