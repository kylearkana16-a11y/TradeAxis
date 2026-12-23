import { expect, test } from "vitest";
import { toAccount, type AccountRecord } from "@/lib/accounts/account-input";
import type { Account } from "@/lib/domain/types";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureAccounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureStrategies as strategies } from "@/lib/fixtures/strategies";
import { fixtureTrades } from "@/lib/fixtures/trades";
import { buildReport } from "@/lib/report-builder";
import { filterReportAccounts, reportData, type ReportSettings } from "@/lib/reports";
import { filterText } from "@/components/reports/report-filters";

/** P2G: trading reports follow Real / Demo / All like the other views; balances come only from a recorded snapshot. */
const demoId = fixtureAccounts[0].id;
const accounts: Account[] = fixtureAccounts.map((a) => (a.id === demoId ? { ...a, environment: "demo" } : a));
const trades = fixtureTrades;
const settings = (patch: Partial<ReportSettings> = {}): ReportSettings => ({
  type: "portfolio", scope: "all", from: "2026-01-01", to: "2026-12-31", strategyId: "all", firm: "all", accountType: "all", category: "all",
  group: "all", status: "all", deductibility: "all", currency: "USD", maskLogins: true, includeTrades: false, includeCertificates: false, ...patch,
});
const net = (environment?: ReportSettings["environment"]) =>
  buildReport({ accounts, trades, cash, strategies }, settings({ environment }))!.figures.find((f) => f.label === "Realized net P&L")!.value;
const sum = (ids: (a: Account) => boolean) => tradeStats(trades.filter((t) => accounts.some((a) => a.id === t.account && ids(a)))).net;

test("trading reports are real by default and follow Demo and All", () => {
  expect(net()).toBe(net("real"));
  expect(net("real")).toBe(sum((a) => a.id !== demoId));
  expect(net("demo")).toBe(sum((a) => a.id === demoId));
  expect(net("all")).toBe(sum(() => true));
  expect(filterReportAccounts(accounts, settings()).some((a) => a.id === demoId)).toBe(false);
  expect(filterReportAccounts(accounts, settings(), "demo").map((a) => a.id)).toEqual([demoId]);
  // The portfolio report uses the same accounts.
  const data = { accounts, trades, strategies, assignments: {}, certificates: [] };
  expect(reportData(data, settings({ environment: "demo" }))!.stats.net).toBe(net("demo"));
});

test("financial reports stay real whatever the environment", () => {
  const source = { accounts, trades, cash, strategies };
  const figures = (environment?: ReportSettings["environment"]) => buildReport(source, settings({ type: "financial", environment }))!.figures;
  expect(figures("demo")).toEqual(figures());
  expect(figures("all")).toEqual(figures());
});

test("a report names a demo or mixed environment; real needs no line; financial reports never name one", () => {
  expect(filterText(settings(), strategies)).toBeNull();
  expect(filterText(settings({ environment: "demo" }), strategies)).toContain("Simulated results");
  expect(filterText(settings({ environment: "all" }), strategies)).toContain("Mixed results");
  expect(filterText(settings({ type: "financial", environment: "all" }), strategies)).toBeNull();
});

const record: AccountRecord = {
  id: "a1", propFirmId: null, providerName: "IC Markets", broker: "", label: "IC Live", code: "IC", type: "Personal Live", status: "Active",
  size: null, login: "123456", server: "ICM-Live", platform: "MT5", openedOn: null, openingBalance: "10000.00", createdOn: "2026-12-01",
  archivedOn: null, environment: "real", stage: null, currency: "USD", connection: null,
};

test("balance and equity come only from the newest recorded snapshot; none recorded stays unknown", () => {
  expect(toAccount(record)).toMatchObject({ balance: null, equity: null, observedAt: null, openingBalance: 10000 });
  const snap = { observedAt: "2026-12-31T10:00:00.000Z", balance: "10380.10", equity: null };
  expect(toAccount({ ...record, snapshot: snap })).toMatchObject({ balance: 10380.1, equity: null, observedAt: snap.observedAt });
  expect(toAccount({ ...record, snapshot: { ...snap, equity: "10391.00" } }).equity).toBe(10391);
});
