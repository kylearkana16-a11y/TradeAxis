import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { safeReturn } from "@/lib/auth";
import { contentSecurityPolicy, DATA_POLICY, staticHeaders } from "@/lib/security-headers";
import { readServerEnv } from "@/server/env";
import { fromOtherSite, fromOwnPage } from "@/server/origin";

/* P2K.6: headers, origins, cookies and hosted settings. No network and no database. */

const OWNER = "6d1f3c1e-7f0a-4a55-9b57-0d6b3f0c1a11";
const LOCAL = { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", DATABASE_URL: "postgresql://tradeaxis_app:pw@127.0.0.1:54322/postgres" };
const REMOTE = { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co", DATABASE_URL: "postgresql://tradeaxis_app.abc:pw@pooler.supabase.com:6543/postgres?sslmode=verify-full" };
const BASE = { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x", TRADEAXIS_OWNER_ID: OWNER };
const stub = (values: Record<string, string>) => Object.entries(values).forEach(([k, v]) => vi.stubEnv(k, v));
beforeEach(() => stub({ ...BASE, ...LOCAL, APP_URL: "http://localhost:3000", NEXT_PUBLIC_APP_MODE: "personal", VERCEL: "", TRADEAXIS_REGISTRATION: "", TURNSTILE_SITE_KEY: "", TURNSTILE_SECRET_KEY: "" }));
afterEach(() => vi.unstubAllEnvs());

const directive = (policy: string, name: string) => policy.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("content security policy", () => {
  test("a personal page runs only scripts with its nonce, and nothing else may be framed, embedded or sent elsewhere", () => {
    const policy = contentSecurityPolicy({ nonce: "abc", storage: "https://abc.supabase.co", https: true });
    expect(directive(policy, "script-src")).toBe("script-src 'nonce-abc' 'strict-dynamic'");
    expect(directive(policy, "img-src")).toBe("img-src 'self' data: blob: https://abc.supabase.co");
    for (const line of ["script-src-attr 'none'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "frame-src 'none'", "form-action 'self'", "connect-src 'self'", "upgrade-insecure-requests"]) expect(policy.split("; ")).toContain(line);
  });
  test("only a page with the bot check may show Cloudflare's frame; code is evaluated only in development", () => {
    expect(directive(contentSecurityPolicy({ nonce: "a", turnstile: true }), "frame-src")).toBe("frame-src https://challenges.cloudflare.com");
    expect(contentSecurityPolicy({ nonce: "a" })).not.toMatch(/unsafe-eval|cloudflare|upgrade/);
    expect(contentSecurityPolicy({ nonce: "a", development: true })).toContain("'unsafe-eval'");
  });
  test("HSTS goes out over https only", () => {
    const names = (https: boolean) => staticHeaders(https).map((h) => h.key);
    expect(names(false)).toEqual(["X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "Cross-Origin-Opener-Policy", "Cross-Origin-Resource-Policy"]);
    expect(names(true)).toContain("Strict-Transport-Security");
  });
});

describe("requests from other sites", () => {
  let proxy: (request: NextRequest) => Promise<Response>;
  let viewer: object | null;
  beforeEach(async () => {
    vi.resetModules();
    viewer = { sub: OWNER };
    vi.doMock("@/server/session", () => ({ verifiedViewer: async () => viewer }));
    vi.doMock("@/server/auth-client", () => ({ authClient: () => ({}) }));
    ({ proxy } = await import("@/proxy"));
  });
  afterEach(() => {
    vi.doUnmock("@/server/session");
    vi.doUnmock("@/server/auth-client");
  });
  const ask = (address: string, method = "GET", headers: Record<string, string> = {}) => proxy(new NextRequest(`http://localhost:3000${address}`, { method, headers }));
  const OWN = { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" };

  test.each([
    ["no origin", {}],
    ["another site", { origin: "https://attacker.example" }],
    ["an unnamed origin", { origin: "null" }],
    ["another port", { origin: "http://localhost:3001" }],
    ["a sibling site that names ours", { ...OWN, "sec-fetch-site": "same-site" }],
    ["another site that names ours", { ...OWN, "sec-fetch-site": "cross-site" }],
  ])("a change from %s is refused, signed in or not", async (_, headers) => {
    for (const who of [viewer, null]) {
      viewer = who;
      for (const address of ["/login", "/", "/settings", "/api/imports/confirm", `/api/files/${OWNER}`]) expect((await ask(address, "POST", headers)).status, address).toBe(403);
    }
  });
  test("our own pages work, a link from elsewhere opens, and a read of data by another site is refused", async () => {
    expect((await ask("/settings", "POST", OWN)).status).toBe(200);
    expect((await ask("/settings", "GET", { "sec-fetch-site": "cross-site" })).status).toBe(200);
    for (const site of ["cross-site", "same-site"]) expect((await ask("/api/live", "GET", { "sec-fetch-site": site })).status).toBe(403);
    for (const headers of [{}, { "sec-fetch-site": "none" }, OWN] as Record<string, string>[]) expect((await ask("/api/live", "GET", headers)).status).toBe(200);
  });
  test("the connector sends no origin and is not affected", async () => {
    const answer = await ask("/api/connector/v1/sync", "POST");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-security-policy")).toBe(DATA_POLICY);
  });
  test("each page gets a nonce of its own, and one that a visitor sends is not used", async () => {
    const sent = { "x-nonce": "mine", "content-security-policy": "script-src 'nonce-mine'" };
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const { headers } = await ask("/", "GET", sent);
      const nonce = /'nonce-([^']+)'/.exec(headers.get("content-security-policy") ?? "")![1];
      expect(headers.get("x-middleware-request-x-nonce")).toBe(nonce);
      expect(headers.get("x-middleware-request-content-security-policy")).toBe(headers.get("content-security-policy"));
      seen.add(nonce);
    }
    expect(seen.size).toBe(3);
    expect(seen.has("mine")).toBe(false);
  });
  test("a visitor is led to the sign-in page of this site only", async () => {
    viewer = null;
    const answer = await ask("//attacker.example/%5c?next=https://attacker.example");
    expect(answer.status).toBe(307);
    const to = new URL(answer.headers.get("location")!);
    expect([to.origin, to.pathname, to.searchParams.get("next")]).toEqual(["http://localhost:3000", "/login", null]);
  });
});

test("the Host a visitor chose is no proof of origin once the app has a public address", () => {
  const from = (url: string, headers: Record<string, string>) => new NextRequest(url, { method: "POST", headers });
  stub({ APP_URL: "https://tradeaxis.example" });
  expect(fromOwnPage(from("https://tradeaxis.example/", { origin: "https://tradeaxis.example" }))).toBe(true);
  expect(fromOwnPage(from("https://attacker.example/", { origin: "https://attacker.example" }))).toBe(false);
  expect(fromOwnPage(from("https://tradeaxis.example/", { origin: "http://tradeaxis.example" }))).toBe(false);
  expect(fromOtherSite(from("https://tradeaxis.example/", {}))).toBe(false);
});

test("sign-in returns to the connector's page or nowhere", () => {
  for (const bad of ["https://attacker.example", "//attacker.example", "/\\attacker.example", "/connector/authorize?x=1#https://a", "/connector/authorize/../../x", "javascript:alert(1)", "/settings", "", null, 5]) expect(safeReturn(bad), String(bad)).toBeNull();
  expect(safeReturn("/connector/authorize?c=abc")).toBe("/connector/authorize?c=abc");
});

describe("session cookies", () => {
  async function options(appUrl: string) {
    vi.resetModules();
    vi.stubEnv("APP_URL", appUrl);
    const create = vi.fn<(...given: unknown[]) => object>(() => ({}));
    vi.doMock("@supabase/ssr", () => ({ createServerClient: create }));
    const set: { name: string; options: { maxAge?: number } }[] = [];
    const { authClient } = await import("@/server/auth-client");
    authClient({ getAll: () => [], setAll: (list) => void set.push(...(list as typeof set)) });
    vi.doUnmock("@supabase/ssr");
    const given = create.mock.calls[0][2] as { cookies: { setAll: (list: unknown[], headers: object) => void }; cookieOptions: Record<string, unknown> };
    given.cookies.setAll([{ name: "a", value: "1", options: { maxAge: 400 * 86_400 } }, { name: "b", value: "", options: { maxAge: 0 } }], {});
    return { cookie: given.cookieOptions, ages: set.map((c) => c.options.maxAge) };
  }
  test("scripts never see them; over https they belong to this exact host; a month without a visit ends them", async () => {
    const hosted = await options("https://tradeaxis.example");
    expect(hosted.cookie).toEqual({ httpOnly: true, sameSite: "lax", secure: true, path: "/", name: "__Host-tradeaxis" });
    expect(hosted.ages).toEqual([30 * 86_400, 0]);
    expect((await options("http://localhost:3000")).cookie).toEqual({ httpOnly: true, sameSite: "lax", secure: false, path: "/" });
  });
});

describe("hosted settings", () => {
  const hosted = { ...BASE, ...REMOTE, APP_URL: "https://tradeaxis.example", VERCEL: "1", VERCEL_ENV: "production" };
  test("a hosted build needs https and refuses privileged credentials without showing them", async () => {
    const build = async (values: Record<string, string>) => {
      vi.resetModules();
      stub({ ...hosted, SUPABASE_SERVICE_ROLE_KEY: "", DIRECT_URL: "", ...values });
      return (await import("../../next.config")).default;
    };
    const headers = (await (await build({})).headers!())[0].headers.map((h) => h.key);
    expect(headers).toContain("Strict-Transport-Security");
    await expect(build({ APP_URL: "http://localhost:3000" })).rejects.toThrow(/public https address/);
    for (const name of ["SUPABASE_SERVICE_ROLE_KEY", "DIRECT_URL"]) await expect(build({ [name]: "pw-1" })).rejects.toThrow(new RegExp(`^(?!.*pw-1)${name} must not be set`));
  });
  test("only the production deployment reaches the project", () => {
    expect(readServerEnv(hosted).appUrl).toBe("https://tradeaxis.example");
    for (const kind of ["preview", "development", undefined]) expect(() => readServerEnv({ ...hosted, VERCEL_ENV: kind })).toThrow(/Only the production deployment/);
  });
  test("the bot check needs both keys, never a test key, and stays off on the project while registration is closed", () => {
    const keys = { TURNSTILE_SITE_KEY: "0x4AAA", TURNSTILE_SECRET_KEY: "0x4BBB" };
    expect(readServerEnv({ ...hosted, ...keys }).turnstile).toBeNull();
    expect(readServerEnv({ ...BASE, ...LOCAL, ...keys }).turnstile).toMatchObject({ siteKey: "0x4AAA", verifyUrl: "https://challenges.cloudflare.com/turnstile/v0/siteverify" });
    expect(() => readServerEnv({ ...hosted, TURNSTILE_SITE_KEY: "0x4AAA" })).toThrow(/belong together/);
    expect(() => readServerEnv({ ...hosted, ...keys, TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA" })).toThrow(/test keys/);
    expect(() => readServerEnv({ ...BASE, ...LOCAL, ...keys, TURNSTILE_VERIFY_URL: "https://attacker.example" })).toThrow(/on this computer/);
    expect(readServerEnv({ ...hosted, ...keys, TURNSTILE_VERIFY_URL: "http://127.0.0.1:1" }).turnstile).toBeNull();
  });
  test("no push deploys by itself", () => {
    expect(JSON.parse(readFileSync("vercel.json", "utf8"))).toMatchObject({ git: { deploymentEnabled: false } });
  });
});

test("every route under /api checks who asks before anything else", () => {
  const files = readdirSync("src/app/api", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("route.ts")).map((f) => f.split(path.sep).join("/"));
  expect(files.length).toBeGreaterThanOrEqual(13);
  for (const file of files) {
    const text = readFileSync(`src/app/api/${file}`, "utf8");
    // Codes, pairing and claims are what a connector without a token calls; they are limited per address instead.
    const open = ["connect", "pair", "desktop/claim"].some((p) => file === `connector/v1/${p}/route.ts`);
    expect(text, file).toMatch(file.startsWith("connector/") ? (open ? /takeRate\(/ : /await deviceGate\(/) : /await currentViewer\(\)/);
    expect(text, file).not.toMatch(/access-control-allow/i);
  }
});
