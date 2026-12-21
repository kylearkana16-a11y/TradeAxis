import { defineConfig } from "@playwright/test";

/** Runs against the production build (`npm run build` first) in the locally installed Chrome. */
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  // In CI, a forgotten `test.only` fails the run instead of skipping the rest of the suite.
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: "http://localhost:3210",
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    screenshot: process.env.CI ? "only-on-failure" : "off",
  },
  webServer: { command: "npm run start -- -p 3210", url: "http://localhost:3210", reuseExistingServer: false },
});
