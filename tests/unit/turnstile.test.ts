import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BOT_FIELD } from "@/lib/turnstile";
import { refusedAsBot } from "@/server/turnstile";

/* P2K.6: the server side of the bot check. Cloudflare's answers are made up here; nothing leaves this computer. */

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const SECRET = "local-secret";
const TOKEN = "token-from-the-page";
const form = (token?: string) => {
  const f = new FormData();
  if (token !== undefined) f.set(BOT_FIELD, token);
  return f;
};
const cloudflare = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const says = (body: object, status = 200) => cloudflare.mockResolvedValue(Response.json(body, { status }));
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", DATABASE_URL: "postgresql://tradeaxis_app:pw@127.0.0.1:54322/postgres", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
    TRADEAXIS_REGISTRATION: "open", APP_URL: "http://localhost:3000", VERCEL: "", TRADEAXIS_TRUSTED_PROXY: "", TURNSTILE_SITE_KEY: "local-site", TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_VERIFY_URL: "",
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  cloudflare.mockReset();
  vi.stubGlobal("fetch", cloudflare);
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("bot check", () => {
  test("without keys nothing is asked for or sent", async () => {
    vi.stubEnv("TURNSTILE_SITE_KEY", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    expect(await refusedAsBot(form(), "register")).toBeNull();
    expect(cloudflare).not.toHaveBeenCalled();
  });
  test("a token of this form and this site passes; the secret goes to Cloudflare only, in the body", async () => {
    says({ success: true, action: "register", hostname: "localhost" });
    expect(await refusedAsBot(form(TOKEN), "register")).toBeNull();
    const [url, init] = cloudflare.mock.calls[0];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(String(init.body))).toEqual({ secret: SECRET, response: TOKEN });
  });
  test("a missing or oversized token is refused without asking Cloudflare", async () => {
    for (const f of [form(), form(""), form("x".repeat(2049))]) expect(await refusedAsBot(f, "sign-in")).toMatch(/Complete the verification/);
    expect(cloudflare).not.toHaveBeenCalled();
  });
  test.each([
    ["another form", { success: true, action: "sign-in", hostname: "localhost" }, /not accepted/],
    ["another site", { success: true, action: "register", hostname: "attacker.example" }, /not accepted/],
    ["a truthy word instead of true", { success: "true", action: "register", hostname: "localhost" }, /not accepted/],
    ["an invented token", { success: false, "error-codes": ["invalid-input-response"] }, /not accepted/],
    ["a used or expired token", { success: false, "error-codes": ["timeout-or-duplicate"] }, /expired/],
    ["a wrong secret", { success: false, "error-codes": ["invalid-input-secret"] }, /unavailable/],
    ["an unexpected answer", {}, /not accepted/],
  ])("refuses %s", async (_, answer, message) => {
    says(answer);
    expect(await refusedAsBot(form(TOKEN), "register")).toMatch(message);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(new RegExp(`${TOKEN}|${SECRET}`));
  });
  test("nobody is let through while Cloudflare does not answer", async () => {
    cloudflare.mockRejectedValue(new TypeError("fetch failed"));
    expect(await refusedAsBot(form(TOKEN), "recovery")).toMatch(/unavailable/);
    cloudflare.mockResolvedValue(new Response("<html>", { status: 502 }));
    expect(await refusedAsBot(form(TOKEN), "recovery")).toMatch(/unavailable/);
  });
});
