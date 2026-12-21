import { expect, test } from "vitest";
import { monthTotals } from "@/lib/analytics/calendar";
import { monthlyGap, monthlyValues, monthRange, parseMonth, recordYears } from "@/lib/analytics/monthly";
import { periodPerformance } from "@/lib/analytics/period-performance";
import { dailyReturns } from "@/lib/analytics/returns";
import { overviewData } from "@/lib/finance/overview";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";
import { reportData } from "@/lib/reports";

const data = { accounts, trades, cash };
const input = { ...data, scope: "all", type: "all" as const };
const december = (metric: Parameters<typeof monthlyValues>[0], patch = {}) => monthlyValues(metric, 2026, { ...input, ...patch })[11].value;

test("months without a value are empty, never zero", () => {
  const net = monthlyValues("net", 2026, input);
  expect(net.map((m) => m.name).join(" ")).toBe("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec");
  expect(net.slice(0, 10).every((m) => m.value === null && !m.future)).toBe(true);
  expect(monthlyValues("count", 2026, input)[0].value).toBeNull();
  const next = monthlyValues("net", 2027, input);
  expect(next.every((m) => m.future && m.value === null)).toBe(true);
});

test("a month reconciles with the cards, the calendar, the periods and the report", () => {
  const overview = overviewData({ ...data, period: "month", type: "all", accountId: "all" });
  expect(december("net")).toBe(overview.stats.net);
  expect(december("count")).toBe(overview.stats.count);
  expect(december("expenses")).toBe(overview.summary.expenses);
  expect(december("cash")).toBe(overview.summary.net);
  expect(december("net")).toBe(periodPerformance(data, {}).find((r) => r.range.id === "month")!.current.stats.net);
  const report = reportData(
    { ...data, strategies: [], assignments: {}, certificates: [] },
    { type: "portfolio", firm: "all", accountType: "all", category: "all", group: "all", status: "all", deductibility: "all", currency: "USD", scope: "all", ...monthRange("2026-12"), strategyId: "all", maskLogins: true, includeTrades: false, includeCertificates: false },
  )!;
  expect(december("net")).toBe(report.stats.net);

  const account = accounts.find((a) => a.id === "acg")!;
  const own = trades.filter((t) => t.account === "acg");
  expect(december("gain", { scope: "acg" })).toBeCloseTo(monthTotals(own, dailyReturns(account, data), monthRange("2026-12")).gain!, 10);
});

test("cash flow follows the finance type, as the cards do", () => {
  for (const type of ["prop", "live"] as const) {
    const { summary } = overviewData({ ...data, period: "month", type, accountId: "all" });
    expect(december("cash", { scope: type, type })).toBe(type === "prop" ? summary.prop.net : summary.live.net);
  }
});

test("unsupported metrics explain themselves", () => {
  const noBase = { accounts: [{ ...accounts[2], balance: null, openingBalance: null }], scope: "personal" };
  expect(december("gain", noBase)).toBeNull();
  expect(monthlyGap("gain", { ...input, ...noBase })).toContain("opening balance");
  expect(december("margin", { scope: "personal" })).toBeNull();
  expect(monthlyGap("margin", { ...input, scope: "personal" })).toContain("no recognized business income");
  expect(monthlyGap("r", input)).toContain("initial risk");
});

test("months and years are parsed strictly", () => {
  expect(parseMonth("2026-12")).toEqual({ year: 2026, month: 11 });
  expect(["2026-13", "2026-1", "x", "2026-12-01"].map(parseMonth)).toEqual([null, null, null, null]);
  expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  expect(recordYears([{ date: "2024-05-01" }, { date: "2024-06-01" }])).toEqual([2026, 2024]);
});
