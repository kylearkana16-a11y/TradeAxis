import { expect, test } from "vitest";
import { allotSegments, breakdown, BREAKDOWNS } from "@/lib/analytics/breakdown";
import type { ChartMetric } from "@/lib/analytics/series";
import type { CashRecord } from "@/lib/domain/types";
import { overviewData } from "@/lib/finance/overview";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureStrategies as strategies } from "@/lib/fixtures/strategies";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const base = { accounts, trades, cash, period: "month", type: "prop", accountId: "all" } as const;
const view = (patch: Partial<Parameters<typeof overviewData>[0]> = {}) => overviewData({ ...base, ...patch });

test("account choices follow the finance type", () => {
  expect(view().choices.map((a) => a.id)).toEqual(["acg", "eval", "old", "edge"]);
  expect(view({ type: "live" }).choices.map((a) => a.id)).toEqual(["personal"]);
  expect(view({ type: "all" }).choices).toHaveLength(accounts.length);
});

test("an account of the other finance type falls back to all", () => {
  expect(view({ type: "live", accountId: "acg" })).toMatchObject({ selected: "all", scope: "live" });
});

test("metrics and charts share one scope", () => {
  for (const period of ["month", "week", "all"] as const) {
    for (const [type, accountId] of [["all", "all"], ["all", "personal"], ["prop", "all"], ["prop", "old"], ["prop", "acg"], ["live", "all"]] as const) {
      const d = view({ period, type, accountId });
      const net = { all: d.summary.net, prop: d.summary.prop.net, live: d.summary.live.net }[type];
      expect(d.chart("profit").values.at(-1) ?? 0).toBeCloseTo(d.stats.net, 2);
      expect(d.chart("pnl").values.reduce((a, b) => a + b, 0)).toBeCloseTo(d.stats.net, 2);
      expect(d.chart("cash").values.at(-1) ?? 0, `${type} ${accountId} ${period}`).toBeCloseTo(net, 2);
    }
  }
});

test("general expenses count in the whole business only", () => {
  const software: CashRecord = { id: "M-g", date: "2026-12-10", account: "", kind: "FX Replay", group: "overhead", amount: 100, status: "Paid", source: "Manual preview" };
  const net = (type: "all" | "prop" | "live", accountId = "all", records: CashRecord[] = [...cash, software]) => view({ type, accountId, cash: records }).chart("cash").value;
  expect(net("all")).toBe(net("all", "all", cash)! - 100);
  for (const [type, id] of [["prop", "all"], ["live", "all"], ["all", "acg"], ["all", "personal"]] as const) expect(net(type, id)).toBe(net(type, id, cash));
  expect(view({ type: "all", cash: [...cash, software] }).stats).toEqual(view({ type: "all" }).stats);
});

test("charts without a sound basis say so instead of drawing one", () => {
  const all = view({ type: "all" });
  for (const metric of ["growth", "balance", "profitMargin", "equity", "margin", "drawdown"] as ChartMetric[]) {
    expect(all.chart(metric), metric).toMatchObject({ value: null, values: [], unavailable: expect.any(String) });
  }
  const one = view({ accountId: "acg" });
  expect(one.chart("growth").value).toBeGreaterThan(0);
  expect(one.chart("balance")).toMatchObject({ value: 52040, fromZero: false });
  expect(one.chart("profitMargin").unavailable).toMatch(/not broker margin/);
  expect(view({ type: "live" }).chart("cash")).toMatchObject({ signed: false, value: 500 });
});

const parts = (kind: (typeof BREAKDOWNS)[number][0], d = view({ type: "all" }), whole = true) =>
  breakdown(kind, { accounts: d.accounts, trades: d.trades, cash: d.cash, strategies, whole });

test("every breakdown adds up to its own total", () => {
  const d = view({ type: "all" });
  expect(parts("profit").total).toBeCloseTo(d.stats.net, 2);
  expect(parts("strategy").total).toBeCloseTo(d.stats.net, 2);
  expect(parts("activity").total).toBe(d.stats.count);
  expect(parts("expenses").total).toBe(d.summary.expenses);
  expect(parts("expenses").items.map((i) => i.label)).toEqual(["Prop firms", "General expenses"]);
  expect(parts("distribution")).toMatchObject({ unit: "count", total: 5 });
  // The breached challenge no longer holds an allocation, and a live account never does.
  expect(parts("allocation")).toMatchObject({ total: 125000 });
  for (const [kind] of BREAKDOWNS) {
    for (const whole of [true, false]) {
      const { items, total } = parts(kind, d, whole);
      expect(items.reduce((sum, i) => sum + i.value, 0), kind).toBeCloseTo(total, 2);
      expect(items.reduce((sum, i) => sum + (i.share ?? 0), 0), kind).toBeCloseTo(100, 8);
    }
  }
});

test("gains and losses never share one arc", () => {
  const d = view({ type: "all" });
  const mixed = { ...d, trades: [{ ...trades[0], account: "acg", net: 300 }, { ...trades[0], id: "x", account: "personal", net: -100 }] };
  expect(parts("profit", mixed)).toMatchObject({ total: 200, items: [{ id: "prop", share: 100 }, { id: "live", value: -100, share: null }] });
  expect(parts("profit", mixed).note).toMatch(/Losses are listed apart/);
  const losses = { ...mixed, trades: mixed.trades.map((t) => ({ ...t, net: -50 })) };
  expect(parts("profit", losses)).toMatchObject({ total: -100, items: [{ share: 50 }, { share: 50 }] });
  const empty = { ...mixed, trades: [], cash: [], accounts: [] };
  for (const [kind] of BREAKDOWNS) expect(parts(kind, empty), kind).toMatchObject({ total: 0, items: [] });
});

test("small groups are merged, foreign expenses are reported", () => {
  const record = (kind: string, amount: number, currency?: string): CashRecord => ({ id: kind, date: "2026-12-01", account: "", kind, group: "overhead", amount, currency, status: "Paid", source: "Manual preview" });
  const d = { ...view({ type: "all" }), cash: [..."abcdefg"].map((k, i) => record(k, i + 1)).concat(record("peso", 900, "PHP")) };
  const result = parts("expenses", d, false);
  expect(result.items.map((i) => i.label)).toEqual(["g", "f", "e", "d", "Other (3)"]);
  expect(result).toMatchObject({ total: 28, note: "1 expense in another currency not included." });
});

test("segments fill the arc and keep every item visible", () => {
  for (const shares of [[100], [50, 50], [99.5, 0.3, 0.2], [33.3, 33.3, 33.4], [98, 0.5, 0.5, 0.5, 0.5]]) {
    const counts = allotSegments(shares, 66);
    expect(counts.reduce((a, b) => a + b)).toBe(66);
    expect(Math.min(...counts)).toBeGreaterThan(0);
  }
  expect(allotSegments([], 66)).toEqual([]);
});
