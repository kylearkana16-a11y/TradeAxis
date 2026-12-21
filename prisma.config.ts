import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";
import { migrationUrl } from "./prisma/guard";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const direct = process.env.DIRECT_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // `generate` and `validate` need no database, so the URL is optional.
  ...(direct && { datasource: { url: migrationUrl(direct, process.argv.slice(2)) } }),
});
