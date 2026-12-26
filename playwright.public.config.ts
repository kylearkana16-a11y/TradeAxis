import { defineConfig } from "@playwright/test";

/**
 * P2K.5: registration, onboarding and account tests with registration open, against the same disposable local Supabase stack as
 * playwright.auth.config.ts. They create and delete users, so they refuse any other server.
 */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (new URL(url || "http://missing").hostname !== "127.0.0.1") throw new Error("Registration tests run against a local Supabase stack only.");
if (process.env.TRADEAXIS_REGISTRATION !== "open") throw new Error("Registration tests need TRADEAXIS_REGISTRATION=open.");
const port = process.env.PORT ?? "3000";

export default defineConfig({
  testDir: "tests/auth-public",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: `http://localhost:${port}`, channel: "chrome", viewport: { width: 1440, height: 900 }, screenshot: "only-on-failure" },
  webServer: { command: `npm run start -- -p ${port}`, url: `http://localhost:${port}/login`, reuseExistingServer: false },
});
