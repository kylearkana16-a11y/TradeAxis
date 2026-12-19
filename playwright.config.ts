import { defineConfig } from "@playwright/test";

/** Runs against the production build (`npm run build` first) in the locally installed Chrome. */
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  use: { baseURL: "http://localhost:3210", channel: "chrome", viewport: { width: 1440, height: 900 } },
  webServer: { command: "npm run start -- -p 3210", url: "http://localhost:3210", reuseExistingServer: false },
});
