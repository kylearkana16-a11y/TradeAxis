import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // The real module refuses to load outside a React Server build.
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    } },
  test: { include: ["tests/unit/**/*.test.ts"] },
});
