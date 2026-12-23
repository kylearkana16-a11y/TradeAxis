import { afterEach, expect, test, vi } from "vitest";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureStrategies as strategies } from "@/lib/fixtures/strategies";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";
import { applyReportingCurrency } from "@/lib/finance/reporting";
import { buildReport } from "@/lib/report-builder";
import type { ReportSettings } from "@/lib/reports";

/**
 * Labels of exported reports (found by the P2G-R authenticated acceptance): a column never names a currency its values are not in, and a
 * personal workspace's HTML and PDF export is never titled as the demo.
 */
const settings: ReportSettings = {
  type: "liveFinance", scope: "all", from: "2026-11-01", to: "2026-12-19", strategyId: "all", firm: "all", accountType: "all", category: "all",
  group: "all", status: "all", deductibility: "all", currency: "all", maskLogins: true, includeTrades: false, includeCertificates: false,
};

afterEach(() => {
  applyReportingCurrency("USD");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

test("the live trading financial report labels trading P&L in the report's own currency, not always USD", () => {
  vi.stubGlobal("window", {});
  applyReportingCurrency("EUR");
  const report = buildReport({ accounts, trades, strategies, cash }, settings)!;
  expect(report.currency).toBe("EUR");
  const headers = report.tables.flatMap((t) => t.columns.map(([header]) => header));
  expect(headers).toContain("Net trading P&L");
  expect(headers.filter((h) => /\((USD|EUR)\)/.test(h))).toEqual([]);
});

test("a personal workspace's report document is not titled as the demo; the demo's still is", async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_MODE", "personal");
  const personal = await import("@/lib/report-document");
  expect(personal.reportDocument("<p>x</p>", "Financial Summary")).toContain("<title>AXIS Financial Summary</title>");
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_APP_MODE", "demo");
  const demo = await import("@/lib/report-document");
  expect(demo.reportDocument("<p>x</p>", "Financial Summary")).toContain("<title>AXIS Financial Summary — DEMO</title>");
});
