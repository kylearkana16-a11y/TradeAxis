import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, expect, inject, test, vi } from "vitest";

const admin = new Client(inject("adminUrl"));
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  await admin.connect();
});
afterAll(() => admin.end());

const rows = async (table: string, column: string, user: string) =>
  (await admin.query(`SELECT count(*)::int AS n FROM app.${table} WHERE ${column} = $1`, [user])).rows[0].n;

test("the first visits create one profile and one empty workspace, even at the same moment", async () => {
  const sub = randomUUID();
  const opened = await Promise.all(Array.from({ length: 5 }, () => openWorkspace({ sub })));
  expect(new Set(opened.map((o) => o.workspace.id)).size).toBe(1);
  expect(opened[0].workspace).toMatchObject({ name: "My Workspace", baseCurrency: "USD", reportingTimezone: "Asia/Manila" });
  expect(await openWorkspace({ sub })).toEqual(opened[0]);
  expect([await rows("user_profiles", "id", sub), await rows("workspaces", "owner_id", sub)]).toEqual([1, 1]);
  const id = opened[0].workspace.id;
  for (const table of ["accounts", "trades", "ledger_entries", "strategies"]) expect(await rows(table, "workspace_id", id), table).toBe(0);
});

test("repairs a profile without a workspace, keeps its values and ignores a test workspace", async () => {
  const sub = randomUUID();
  await admin.query("INSERT INTO app.user_profiles (id, name) VALUES ($1, 'Ana')", [sub]);
  await admin.query("INSERT INTO app.workspaces (owner_id, name, is_test) VALUES ($1, 'Synthetic', true)", [sub]);
  const { profile, workspace } = await openWorkspace({ sub });
  expect(profile.name).toBe("Ana");
  expect(workspace.name).toBe("My Workspace");
});

test("users on the same pooled connections never see each other", async () => {
  const users = Array.from({ length: 20 }, () => randomUUID());
  const opened = await Promise.all(users.map((sub) => openWorkspace({ sub })));
  const again = await Promise.all(users.map((sub) => openWorkspace({ sub })));
  expect(new Set(opened.map((o) => o.workspace.id)).size).toBe(users.length);
  expect(again).toEqual(opened);
});
