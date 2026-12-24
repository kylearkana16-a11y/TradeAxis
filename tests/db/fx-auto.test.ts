import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields } from "@/lib/accounts/account-input";

/*
 * P2I-R2 automatic exchange rates, as the restricted app role under row level security, on the disposable test database. The provider
 * is never called: every answer is injected, shaped like Frankfurter's. Records are synthetic.
 */

type FxAuto = typeof import("@/server/dal/fx-auto");
type Fetcher = import("@/server/fx/provider").Fetcher;
const admin = new Client(inject("adminUrl"));
let fx: FxAuto;
let provider: typeof import("@/server/fx/provider");
let accounts: typeof import("@/server/dal/accounts");
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
let setReportingCurrency: typeof import("@/server/dal/currency").setReportingCurrency;
let createExchangeRate: typeof import("@/server/dal/currency").createExchangeRate;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  fx = await import("@/server/dal/fx-auto");
  provider = await import("@/server/fx/provider");
  accounts = await import("@/server/dal/accounts");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  ({ setReportingCurrency, createExchangeRate } = await import("@/server/dal/currency"));
  await admin.connect();
});
afterAll(() => admin.end());
beforeEach(() => provider.resetProviderState());

const TODAY = "2026-12-24";

async function eurWorkspace() {
  const viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  const parsed = parseAccountFields(
    { type: "Personal Live", provider: "Synthetic Broker", label: "EUR live", login: String(Math.floor(Math.random() * 1e9)), server: "Synthetic-Live", status: "Active", size: "", openedOn: "2026-11-01", openingBalance: "", currency: "EUR" },
    "2026-12-23",
  );
  if ("error" in parsed) throw new Error(parsed.error);
  const { account } = await accounts.createAccount(viewer, parsed.value, firmKey(parsed.value.providerName));
  return { viewer, workspace: workspace.id, account: account.id };
}

/** One synthetic closed EUR trade on `day`. */
const seedTrade = (workspace: string, account: string, day: string) =>
  admin.query(
    `INSERT INTO app.trades (workspace_id, account_id, trading_day, opened_at, closed_at, symbol, direction, lots, recorded_net)
     VALUES ($1, $2, $3::date, $3::date + time '09:00', $3::date + time '10:00', 'EURUSD', 'Buy', 1, 100)`,
    [workspace, account, day],
  );

/** A Frankfurter-shaped answer: EUR in USD on the given publication days. Records each requested URL. */
function answering(rates: Record<string, number>, urls: string[] = []): Fetcher {
  return async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ base: "EUR", start_date: "", end_date: "", rates: Object.fromEntries(Object.entries(rates).map(([d, r]) => [d, { USD: r }])) }) };
  };
}
const failing: Fetcher = async () => {
  throw new Error("network down");
};
const saved = async (workspace: string) =>
  (await admin.query("SELECT base_currency AS b, quote_currency AS q, rate_date::text AS d, rate::text AS r, source, reference FROM app.exchange_rates WHERE workspace_id = $1 ORDER BY rate_date", [workspace])).rows;

describe("P2I-R2 automatic exchange rates", () => {
  test("missing historical days are fetched once, saved with source and publication day; weekends use the previous publication", async () => {
    const { viewer, workspace, account } = await eurWorkspace();
    await seedTrade(workspace, account, "2026-12-18"); // Friday
    await seedTrade(workspace, account, "2026-12-19"); // Saturday: no ECB publication
    const urls: string[] = [];
    const first = await fx.refreshRates(viewer, TODAY, answering({ "2026-12-17": 1.05, "2026-12-18": 1.0512 }, urls));
    expect(first.status).toMatchObject({ fetched: 2, failed: false, missing: 0 });
    expect(await saved(workspace)).toEqual([
      { b: "EUR", q: "USD", d: "2026-12-18", r: "1.0512000000", source: "Frankfurter · ECB reference rate", reference: "ECB 2026-12-18" },
      { b: "EUR", q: "USD", d: "2026-12-19", r: "1.0512000000", source: "Frankfurter · ECB reference rate", reference: "ECB 2026-12-18 (previous available rate)" },
    ]);
    // Only currency codes and dates leave the server.
    expect(urls).toEqual(["https://api.frankfurter.dev/v1/2026-12-08..2026-12-19?base=EUR&symbols=USD"]);
    // Saved rates are the cache: nothing is asked again.
    const again = await fx.refreshRates(viewer, TODAY, answering({}, urls));
    expect(again.status).toMatchObject({ fetched: 0, missing: 0 });
    expect(urls).toHaveLength(1);
    const [log] = (await admin.query("SELECT action, changes FROM app.audit_events WHERE workspace_id = $1 AND action = 'exchange_rate.fetched'", [workspace])).rows;
    expect(log.changes).toMatchObject({ provider: "Frankfurter", count: 2, pairs: ["EUR>USD"] });
  });

  test("today before publication is provisional and never saved; a manual rate is never replaced", async () => {
    const { viewer, workspace, account } = await eurWorkspace();
    await seedTrade(workspace, account, TODAY);
    await seedTrade(workspace, account, "2026-12-22");
    await createExchangeRate(viewer, { id: randomUUID(), base: "EUR", quote: "USD", date: "2026-12-22", rate: "1.1", source: "Bank statement", reference: "" }, TODAY);
    const { status, rates } = await fx.refreshRates(viewer, TODAY, answering({ "2026-12-23": 1.04 }));
    expect(status).toMatchObject({ fetched: 0, missing: 0 });
    expect(rates).toEqual([expect.objectContaining({ date: TODAY, rate: "1.0400000000", status: "provisional", reference: "ECB 2026-12-23 (latest available, provisional)" })]);
    expect((await saved(workspace)).map((r) => [r.d, r.r, r.source])).toEqual([["2026-12-22", "1.1000000000", "Bank statement"]]);
  });

  test("provider failure: a saved provider rate of the last 7 days is shown as stale; nothing older, nothing invented", async () => {
    const { viewer, workspace, account } = await eurWorkspace();
    await seedTrade(workspace, account, "2026-12-15");
    await fx.refreshRates(viewer, TODAY, answering({ "2026-12-15": 1.05 }));
    await seedTrade(workspace, account, "2026-12-21");
    await seedTrade(workspace, account, "2026-12-23");
    const { status, rates } = await fx.refreshRates(viewer, TODAY, failing);
    expect(status).toMatchObject({ failed: true, fetched: 0, missing: 1 });
    expect(rates).toEqual([expect.objectContaining({ date: "2026-12-21", rate: "1.0500000000", status: "stale" })]);
    expect(await saved(workspace)).toHaveLength(1);
  });

  test("a malformed answer saves nothing", async () => {
    const { viewer, workspace, account } = await eurWorkspace();
    await seedTrade(workspace, account, "2026-12-18");
    const bad: Fetcher = async () => ({ ok: true, status: 200, json: async () => ({ base: "EUR", rates: { "2026-12-18": { USD: -1 } } }) });
    expect((await fx.refreshRates(viewer, TODAY, bad)).status).toMatchObject({ failed: true, fetched: 0, missing: 1 });
    expect(await saved(workspace)).toHaveLength(0);
  });

  test("switching the reporting currency fetches the new pair; other workspaces get nothing", async () => {
    const owner = await eurWorkspace();
    const stranger = await eurWorkspace();
    await seedTrade(owner.workspace, owner.account, "2026-12-18");
    await setReportingCurrency(owner.viewer, "GBP");
    const gbp: Fetcher = async (url) => {
      expect(url).toContain("base=EUR&symbols=GBP");
      return { ok: true, status: 200, json: async () => ({ base: "EUR", rates: { "2026-12-18": { GBP: 0.83 } } }) };
    };
    expect((await fx.refreshRates(owner.viewer, TODAY, gbp)).status).toMatchObject({ fetched: 1 });
    expect((await saved(owner.workspace)).map((r) => `${r.b}>${r.q}`)).toEqual(["EUR>GBP"]);
    expect(await saved(stranger.workspace)).toHaveLength(0);
    // The other workspace has no records to convert, so nothing is asked for it.
    expect((await fx.refreshRates(stranger.viewer, TODAY, failing)).status).toMatchObject({ missing: 0, failed: false });
  });
});
