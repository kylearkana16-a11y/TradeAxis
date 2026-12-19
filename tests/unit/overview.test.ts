import { expect, test } from "vitest";
import { overviewData } from "@/lib/finance/overview";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const base = { accounts, trades, cash, period: "month", type: "prop", accountId: "all" } as const;

test("account choices follow the finance type", () => {
  expect(overviewData(base).choices.map((a) => a.id)).toEqual(["acg", "eval", "old", "edge"]);
  expect(overviewData({ ...base, type: "live" }).choices.map((a) => a.id)).toEqual(["personal"]);
});

test("an account of the other finance type falls back to all", () => {
  expect(overviewData({ ...base, type: "live", accountId: "acg" })).toMatchObject({ selected: "all", scope: "live" });
});

test("metrics, charts and account rows share one scope", () => {
  for (const period of ["month", "week", "all"] as const) {
    for (const [type, accountId] of [["prop", "all"], ["prop", "old"], ["prop", "acg"], ["live", "all"]] as const) {
      const d = overviewData({ ...base, period, type, accountId });
      expect(d.pnlPoints.at(-1)?.value ?? 0).toBeCloseTo(d.stats.net, 2);
      expect(d.cashPoints.at(-1)?.value ?? 0).toBeCloseTo(type === "prop" ? d.prop.net : d.live.net, 2);
      expect(d.accounts.reduce((n, a) => n + a.stats.net, 0)).toBeCloseTo(d.stats.net, 2);
    }
  }
});
