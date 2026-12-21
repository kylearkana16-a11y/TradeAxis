import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));

/** Database tests. They need TEST_DATABASE_URL, a local server where they create and drop a database of their own. */
export default defineConfig({
  resolve: { alias: { "@": path("./src"), "server-only": path("./node_modules/server-only/empty.js") } },
  test: { include: ["tests/db/**/*.test.ts"], globalSetup: "tests/db/setup.ts" },
});
