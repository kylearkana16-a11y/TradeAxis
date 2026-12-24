import { expect, test } from "vitest";
import { buildManualAccount, type ManualAccountInput } from "@/lib/accounts/manual-account";
import { ACCOUNT_CHARTS, accountData } from "@/lib/finance/account";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const dataFor = (id: string, period: "month" | "all" = "month") =>
  accountData(accounts.find((a) => a.id === id)!, { trades, cash, period });

const newId = (prefix: string) => `${prefix}-test`;
const input: ManualAccountInput = {
  type: "prop", provider: "Sample Prop Firm", name: "Sample 10K", login: "12345678", server: "Sample-Demo", date: "2026-12-19",
  stage: "Prop Evaluation", size: "10000", deposit: "", feeType: "Evaluation fee", fee: "99.50",
};
const build = (patch: Partial<ManualAccountInput> = {}) => buildManualAccount({ ...input, ...patch }, accounts, newId);

test("account figures use only that account's records", () => {
  const d = dataFor("acg");
  expect([...d.trades, ...d.cash].every((r) => r.account === "acg")).toBe(true);
  expect(d).toMatchObject({ floating: -200, stats: { net: 868.68, count: 12 }, prop: { expenses: 149, payouts: 2250, net: 2101, pending: 750 } });
  // 868.68 on an allocation that had already gained 220 in November.
  expect(d.analysis.returns?.absoluteGain).toBeCloseTo(1.737, 3);
  expect(d.analysis.returns?.gain).toBeCloseTo((868.68 / 50220) * 100, 6);
});

test("a demo account's own page shows its own trades and returns (P2I-R2 root cause)", () => {
  // The owner's reference video: an imported demo account showed $0.00 and no trades on its own page while Overview counted them.
  const acg = accounts.find((a) => a.id === "acg")!;
  const demo = { ...acg, environment: "demo" as const };
  const real = accountData(acg, { trades, cash, period: "month" });
  const own = accountData(demo, { trades, cash, period: "month" });
  expect(own.stats).toEqual(real.stats);
  expect(own.trades).toHaveLength(real.trades.length);
  expect(own.analysis.returns?.gain).toBeCloseTo(real.analysis.returns!.gain!, 9);
  expect(own.chart("profit").values.at(-1)).toBeCloseTo(own.stats.net, 2);
});

test("missing values stay missing", () => {
  expect(dataFor("old")).toMatchObject({ floating: null, highest: null, analysis: { returns: { gain: null, drawdown: null } }, stats: { best: null, expectancy: null } });
  // Only broker snapshots can fill these, so they never show a generated path.
  for (const metric of ["equity", "margin"] as const) {
    expect(dataFor("acg", "all").chart(metric)).toMatchObject({ value: null, values: [], unavailable: expect.stringContaining("broker connection") });
  }
});

test("performance charts end on the account's own figures", () => {
  const d = dataFor("acg", "all");
  expect(d.chart("profit").values.at(-1)).toBeCloseTo(d.stats.net, 2);
  expect(d.chart("growth").values.at(-1)).toBeCloseTo(d.analysis.returns!.gain!, 6);
  expect(d.chart("balance").values.at(-1)).toBeCloseTo(52040, 2);
  expect(d.highest).toEqual({ date: "2026-12-16", value: 52040 });
  expect(d.firstTrade).toBe("2026-11-23");
  expect(ACCOUNT_CHARTS.map((m) => d.chart(m).metric)).toEqual(["growth", "balance", "equity", "profit", "drawdown", "margin"]);
});

test("a prop account records its paid fee as a prop expense, never its size as cash", () => {
  expect(build()).toMatchObject({
    account: { type: "Prop Evaluation", status: "Created", size: 10000, equity: null, balance: null, code: "SPF", observedAt: null },
    records: [{ kind: "Evaluation fee", group: "expense", amount: 99.5, status: "Paid", source: "Manual preview" }],
  });
  expect(build({ fee: "" })).toMatchObject({ records: [] });
});

test("a live deposit is a transfer and its fee is a live expense", () => {
  expect(build({ type: "live", size: "", deposit: "250", feeType: "Broker platform fee", fee: "10" })).toMatchObject({
    account: { type: "Personal Live", size: null, code: "MT5" },
    records: [
      { group: "liveExpense", amount: 10, status: "Paid" },
      { kind: "Deposit", group: "transfer", amount: 250, status: "Settled" },
    ],
  });
});

test("invalid and duplicate accounts are rejected", () => {
  const invalid: Partial<ManualAccountInput>[] = [
    { provider: "" }, { login: "12a" }, { server: "" }, { date: "2026-02-30" }, { size: "" }, { size: "0" }, { fee: "-1" }, { fee: "1.005" },
    { feeType: "Broker platform fee" },
  ];
  for (const patch of invalid) expect(build(patch)).toHaveProperty("error");
  expect(build({ login: "87041026", server: "acg-demo (SAMPLE)" })).toEqual({ error: "A matching MT5 account number and server already exists." });
});
