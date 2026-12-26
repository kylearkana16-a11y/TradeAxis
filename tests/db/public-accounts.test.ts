import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { CONSENTS } from "@/lib/consent";
import { as, insert, seedWorkspace } from "./seed";

/*
 * P2K.5: profiles, consents, sessions, the export and account deletion of public users. Supabase's own auth and storage tables are stood in for
 * by minimal ones here; the browser tests (tests/auth/public-accounts) run against the real ones.
 */

const store = vi.hoisted(() => ({ objects: new Set<string>(), failRemove: false }));
vi.mock("@/server/storage", () => {
  class StorageFault extends Error {
    constructor(readonly operation: string, readonly status: number | null, readonly uncertain = false) {
      super(`storage ${operation} failed`);
    }
  }
  return {
    BUCKET: "workspace-files", StorageFault,
    removeObjects: async (keys: string[]) => {
      if (store.failRemove) throw new StorageFault("remove", 503);
      for (const key of keys) store.objects.delete(key);
    },
  };
});

const admin = new Client(inject("adminUrl"));
const app = new Client(inject("appUrl"));
let identity: typeof import("@/server/dal/identity");
let profiles: typeof import("@/server/dal/profile");
let connector: typeof import("@/server/dal/connector");
let db: typeof import("@/server/db");
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  vi.stubEnv("TRADEAXIS_REGISTRATION", "open");
  identity = await import("@/server/dal/identity");
  profiles = await import("@/server/dal/profile");
  connector = await import("@/server/dal/connector");
  db = await import("@/server/db");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  await Promise.all([admin.connect(), app.connect()]);
  await admin.query(`CREATE SCHEMA IF NOT EXISTS auth; CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS auth.sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE)`);
});
afterAll(async () => {
  await admin.query("DROP SCHEMA auth CASCADE");
  await Promise.all([admin.end(), app.end()]);
});

const DENIED = { code: "42501" };
const count = async (sql: string, values: unknown[] = []) => Number((await admin.query(`SELECT count(*) AS n FROM ${sql}`, values)).rows[0].n);
async function newUser() {
  const viewer = { sub: randomUUID(), sessionId: randomUUID(), email: "synthetic@example.com" };
  await admin.query("INSERT INTO auth.users VALUES ($1)", [viewer.sub]);
  await admin.query("INSERT INTO auth.sessions VALUES ($1, $2)", [viewer.sessionId, viewer.sub]);
  const { workspace } = await openWorkspace(viewer, "Chrome on Windows");
  return { viewer, workspace: workspace.id };
}
const signInAgain = async (viewer: { sub: string; email: string }, visit = true) => {
  const other = { ...viewer, sessionId: randomUUID() };
  await admin.query("INSERT INTO auth.sessions VALUES ($1, $2)", [other.sessionId, viewer.sub]);
  if (visit) await openWorkspace(other, "Firefox on Linux");
  return other;
};
const profile = { firstName: "Ana", lastName: "Cruz", username: "", displayName: "", country: "", style: "", timezone: "Europe/London", bio: "" };

describe("profile and welcome window", () => {
  test("a new user starts with an open window and guide; skipping saves only that it was answered", async () => {
    const { viewer } = await newUser();
    expect((await openWorkspace(viewer)).profile).toMatchObject({ onboarding: "pending", guideHidden: false, firstName: "" });
    expect(await profiles.finishOnboarding(viewer, null)).toBeNull();
    expect((await openWorkspace(viewer)).profile).toMatchObject({ onboarding: "done", firstName: "", username: null });
  });

  test("answers are saved, and the name the app shows follows them", async () => {
    const { viewer, workspace } = await newUser();
    const username = `ana_${Date.now() % 1e9}`;
    await profiles.finishOnboarding(viewer, { profile: { ...profile, username }, currency: "PHP", heardFrom: "friend" });
    const opened = await openWorkspace(viewer);
    expect(opened.profile).toMatchObject({ onboarding: "done", firstName: "Ana", lastName: "Cruz", name: "Ana Cruz", username, timezone: "Europe/London" });
    expect(opened.workspace.baseCurrency).toBe("PHP");
    expect((await admin.query("SELECT heard_from FROM app.user_profiles WHERE id = $1", [viewer.sub])).rows[0].heard_from).toBe("friend");
    // The history names the changed fields and holds none of their values.
    const { rows } = await admin.query("SELECT to_jsonb(e)::text AS line FROM app.audit_events e WHERE workspace_id = $1 AND action = 'profile.updated'", [workspace]);
    expect(rows).toHaveLength(1);
    expect(rows[0].line).toContain("firstName");
    expect(rows[0].line).not.toMatch(/Ana|Cruz/);
    const other = await newUser();
    await expect(profiles.saveProfile(other.viewer, { ...profile, username: username.toUpperCase() })).rejects.toThrow(/taken/);
    await expect(profiles.finishOnboarding(other.viewer, { profile, currency: "", heardFrom: "radio" })).rejects.toThrow(/from the list/);
  });

  test("the guide remembers its two steps and whether it is hidden", async () => {
    const { viewer } = await newUser();
    await profiles.setGuide(viewer, { done: "explore" });
    await profiles.setGuide(viewer, { done: "explore", hidden: true });
    expect((await openWorkspace(viewer)).profile).toMatchObject({ guideDone: ["explore"], guideHidden: true });
  });
});

describe("consents", () => {
  test("every answer is a line of its own with the database's time, and none can be changed", async () => {
    const { viewer } = await newUser();
    await expect(identity.saveConsents(viewer, { terms: false })).rejects.toThrow(/must be accepted/);
    await identity.saveConsents(viewer, { terms: true, privacy: true, processing: true, marketing: false });
    await identity.saveConsents(viewer, { terms: true, marketing: true });
    const now = await identity.saveConsents(viewer, { marketing: false });
    expect(now.find((c) => c.document === "marketing")?.granted).toBe(false);
    const { rows } = await admin.query("SELECT document, version, granted, abs(extract(epoch FROM now() - recorded_at)) < 60 AS fresh FROM app.user_consents WHERE user_id = $1", [viewer.sub]);
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.fresh && r.version === CONSENTS[r.document as "terms"].version)).toBe(true);
    const own = (sql: string) => as(app, viewer.sub, () => app.query(sql));
    for (const sql of ["UPDATE app.user_consents SET granted = true", "DELETE FROM app.user_consents",
      `INSERT INTO app.user_consents (user_id, document, version, granted, recorded_at) VALUES ('${viewer.sub}', 'terms', 'x', true, '2020-01-01')`]) await expect(own(sql), sql).rejects.toMatchObject(DENIED);
  });

  test("MT5 connects only after its own consent; withdrawing it stops every connector", async () => {
    const { viewer, workspace } = await newUser();
    await expect(connector.createPairing(viewer)).rejects.toThrow(/Agree to read-only/);
    await identity.saveConsents(viewer, { mt5_sync: true });
    await connector.createPairing(viewer);
    await connector.disconnectAll(viewer);
    await identity.saveConsents(viewer, { mt5_sync: false });
    expect(await count("app.connector_devices WHERE workspace_id = $1 AND status <> 'revoked'", [workspace])).toBe(0);
    await expect(connector.createPairing(viewer)).rejects.toThrow(/Agree to read-only/);
  });
});

describe("sessions", () => {
  test("an ended session stops at its next request, also one that never opened a page", async () => {
    const { viewer } = await newUser();
    const seen = await signInAgain(viewer);
    const unseen = await signInAgain(viewer, false);
    expect((await identity.listSessions(viewer)).map((s) => [s.device, s.current])).toEqual([["Chrome on Windows", true], ["Firefox on Linux", false]]);
    await identity.endSessions(viewer, null, viewer.sessionId);
    for (const ended of [seen, unseen]) {
      await expect(openWorkspace(ended)).rejects.toBeInstanceOf(db.SessionEnded);
      await expect(db.withUser(ended, (d) => d.account.findMany())).rejects.toBeInstanceOf(db.SessionEnded);
    }
    expect(await count("auth.sessions WHERE user_id = $1", [viewer.sub])).toBe(1);
    expect(await identity.listSessions(viewer)).toHaveLength(1);
  });

  test("nobody lists, ends or claims another user's session", async () => {
    const [a, b] = [await newUser(), await newUser()];
    expect(await identity.endSessions(a.viewer, b.viewer.sessionId)).toBe(0);
    expect((await identity.listSessions(a.viewer)).map((s) => s.id)).toEqual([a.viewer.sessionId]);
    await openWorkspace(b.viewer);
    await as(app, a.viewer.sub, () => app.query("SELECT app.touch_session($1, 'x')", [b.viewer.sessionId]));
    expect((await admin.query("SELECT user_id, device FROM app.user_sessions WHERE id = $1", [b.viewer.sessionId])).rows).toEqual([{ user_id: b.viewer.sub, device: "Chrome on Windows" }]);
    for (const sql of ["UPDATE app.user_sessions SET ended_at = NULL", "DELETE FROM app.user_sessions", "SELECT * FROM app.account_deletions"]) await expect(as(app, a.viewer.sub, () => app.query(sql)), sql).rejects.toMatchObject(DENIED);
    for (const call of ["app.end_sessions(NULL, NULL)", "app.delete_account()", "app.touch_session(gen_random_uuid(), '')"]) await expect(as(app, null, () => app.query(`SELECT ${call}`)), call).rejects.toMatchObject(DENIED);
  });
});

test("consents and sessions of another user are never visible", async () => {
  const [a, b] = [await newUser(), await newUser()];
  await identity.saveConsents(b.viewer, { terms: true });
  for (const table of ["user_consents", "user_sessions"]) {
    expect((await as(app, a.viewer.sub, () => app.query(`SELECT 1 FROM app.${table} WHERE user_id = $1`, [b.viewer.sub]))).rowCount, table).toBe(0);
    expect((await as(app, null, () => app.query(`SELECT 1 FROM app.${table}`))).rowCount, table).toBe(0);
  }
  await expect(as(app, a.viewer.sub, () => app.query("INSERT INTO app.user_consents (user_id, document, version, granted) VALUES ($1, 'terms', 'x', true)", [b.viewer.sub]))).rejects.toMatchObject(DENIED);
});

describe("export", () => {
  test("covers every table of a workspace", async () => {
    const { rows } = await admin.query("SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'app' AND column_name = 'workspace_id' ORDER BY 1");
    // Not records of the user: limits, and the passing live figures (P2K.7), whose saved copy is exported with the account.
    const left = ["usage_limits", "live_pictures", "live_rooms", "live_watchers"];
    expect(Object.keys(identity.EXPORT_TABLES).sort()).toEqual(rows.map((r) => r.t).filter((t) => !left.includes(t)));
  });

  test("holds the user's own records exactly, no secret and nobody else's", async () => {
    const [a, b] = [await seedWorkspace(admin, "EXPORT-A"), await seedWorkspace(admin, "EXPORT-B")];
    for (const s of [a, b]) await admin.query("UPDATE app.workspaces SET is_test = false WHERE id = $1", [s.workspace]);
    await insert(admin, "connector_devices", { workspace_id: a.workspace, account_id: a.account, status: "revoked", revoked_at: "2026-12-01T00:00:00Z", mt5_login: "1001" });
    let text = "";
    for await (const part of identity.exportData({ sub: a.user, email: "a@example.com" })) text += part;
    const file = JSON.parse(text);
    expect(file.records.trades).toHaveLength(1);
    expect(text).toContain("208.33500000");
    expect(text).not.toContain(b.workspace);
    expect(text).not.toContain(b.user);
    for (const secret of ["object_key", "token_hash", "pairing_code_hash", "write_token_sha256", "upload_token_sha256"]) expect(text, secret).not.toContain(`"${secret}"`);
    for (const [table, rows] of Object.entries(file.records)) expect((rows as unknown[]).length, table).toBeGreaterThan(0);
  });
});

describe("deletion", () => {
  const owned = async () => (await admin.query("SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'app' AND column_name = 'workspace_id'")).rows.map((r) => r.t as string);
  async function filled(key: string) {
    const s = await seedWorkspace(admin, key);
    await admin.query("UPDATE app.workspaces SET is_test = false WHERE id = $1", [s.workspace]);
    const viewer = { sub: s.user, sessionId: randomUUID() };
    await admin.query("INSERT INTO auth.users VALUES ($1)", [s.user]);
    await admin.query("INSERT INTO auth.sessions VALUES ($1, $2)", [viewer.sessionId, s.user]);
    for (const { object_key } of (await admin.query("SELECT object_key FROM app.files WHERE workspace_id = $1", [s.workspace])).rows) store.objects.add(object_key);
    await openWorkspace(viewer);
    return { ...s, viewer };
  }

  test("removes every record, file and the sign-in, and nothing of anyone else", async () => {
    const [a, b] = [await filled("GONE"), await filled("STAYS")];
    const rate = randomUUID();
    await insert(admin, "exchange_rates", { id: rate, workspace_id: a.workspace, base_currency: "GBP", quote_currency: "USD", rate_date: "2026-12-01", rate: "1.2", source: "x" });
    await admin.query("UPDATE app.exchange_rates SET superseded_at = now() WHERE id = $1", [rate]);
    await insert(admin, "exchange_rates", { workspace_id: a.workspace, base_currency: "GBP", quote_currency: "USD", rate_date: "2026-12-01", rate: "1.3", source: "x", supersedes_id: rate, correction_reason: "x" });
    const before: Record<string, number> = {};
    for (const t of await owned()) before[t] = await count(`app.${t} WHERE workspace_id = $1`, [b.workspace]);
    await identity.deleteAccount(a.viewer);
    for (const t of await owned()) {
      expect(await count(`app.${t} WHERE workspace_id = $1`, [a.workspace]), t).toBe(0);
      expect(await count(`app.${t} WHERE workspace_id = $1`, [b.workspace]), t).toBe(before[t]);
    }
    expect([...store.objects].filter((k) => k.startsWith(a.workspace))).toEqual([]);
    expect([...store.objects].some((k) => k.startsWith(b.workspace))).toBe(true);
    expect(await count("auth.users WHERE id = $1", [a.user])).toBe(0);
    expect(await count("app.user_profiles WHERE id = $1", [a.user])).toBe(0);
    expect(await count("auth.users WHERE id = $1", [b.user])).toBe(1);
    // A token that is still valid opens nothing and makes no new workspace.
    await expect(openWorkspace(a.viewer)).rejects.toBeInstanceOf(db.SessionEnded);
    await expect(openWorkspace({ sub: a.user })).rejects.toBeInstanceOf(db.SessionEnded);
    const { rows } = await admin.query("SELECT to_jsonb(d)::text AS line FROM app.account_deletions d ORDER BY completed_at DESC LIMIT 1");
    expect(rows[0].line).toContain('"trades": 1');
    expect(rows[0].line).not.toContain(a.user);
  });

  test("a private file that cannot be removed stops it, and it can be repeated", async () => {
    const s = await filled("BLOCKED");
    store.failRemove = true;
    await expect(identity.deleteAccount(s.viewer)).rejects.toThrow(/could not be removed yet/);
    expect(await count("app.trades WHERE workspace_id = $1", [s.workspace])).toBe(1);
    expect(await count("auth.users WHERE id = $1", [s.user])).toBe(1);
    store.failRemove = false;
    await identity.deleteAccount(s.viewer);
    expect(await count("app.workspaces WHERE id = $1", [s.workspace])).toBe(0);
  });
});

test("every tester has the full capacity: 8 connected accounts, 100 MB and no plan anywhere", async () => {
  const { viewer, workspace } = await newUser();
  const { loadUsage } = await import("@/server/dal/usage");
  expect(await loadUsage(viewer)).toMatchObject({ accountLimit: 8, storageLimit: 100 * 1024 * 1024 });
  await identity.saveConsents(viewer, { mt5_sync: true });
  const ids: string[] = [];
  for (let n = 0; n < 8; n++) {
    const id = randomUUID();
    ids.push(id);
    await insert(admin, "accounts", { id, workspace_id: workspace, provider_name: "Synthetic", label: `A${n}`, type: "Personal Live", status: "Active", login: String(5000 + n), server: "S-Live", server_key: "s-live" });
  }
  const { devices } = await connector.createConnectCode(viewer, ids.map((accountId) => ({ accountId, zone: "UTC" })));
  expect(devices).toHaveLength(8);
  const plans = await admin.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'app' AND (column_name ~ 'plan$|tier|subscri|trial' OR table_name ~ 'subscri|billing')");
  expect(plans.rows).toEqual([]);
});
