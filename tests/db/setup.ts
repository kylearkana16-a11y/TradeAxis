import { execFileSync } from "node:child_process";
import { Client } from "pg";
import type { TestProject } from "vitest/node";
import { isLoopback } from "../../prisma/guard";

declare module "vitest" {
  interface ProvidedContext {
    adminUrl: string;
    appUrl: string;
  }
}

/** Creates an empty database, applies every migration and drops it afterwards. It never touches an existing database. */
export default async function setup(project: TestProject) {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) throw new Error("Set TEST_DATABASE_URL to a local PostgreSQL 17 server.");
  if (!isLoopback(server)) throw new Error("Database tests run on a local server only.");

  const name = `tradeaxis_test_${Date.now()}`;
  const root = new Client(server);
  await root.connect();
  await root.query(`CREATE DATABASE ${name}`);

  const admin = new URL(server);
  admin.pathname = name;
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DIRECT_URL: admin.href },
    stdio: "pipe",
  });
  await root.query("ALTER ROLE tradeaxis_app LOGIN PASSWORD 'local-test-only'");

  const app = new URL(admin);
  app.username = "tradeaxis_app";
  app.password = "local-test-only";
  project.provide("adminUrl", admin.href);
  project.provide("appUrl", app.href);

  return async () => {
    await root.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await root.end();
  };
}
