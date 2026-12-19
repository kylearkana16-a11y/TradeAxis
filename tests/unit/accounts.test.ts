import { expect, test } from "vitest";
import { buildManualAccount, type ManualAccountInput } from "@/lib/accounts/manual-account";
import { accountData, performanceSeries } from "@/lib/finance/account";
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
  expect(d.stageReturn).toBeCloseTo(1.737, 3);
});

test("missing values stay missing", () => {
  expect(dataFor("old")).toMatchObject({ floating: null, stageReturn: null, drawdown: null, best: null, expectancy: null });
  expect(dataFor("personal").stageReturn).toBeNull();
  expect(performanceSeries(dataFor("personal"), "growth").values).toEqual([]);
});

test("performance charts end on the account's own figures", () => {
  const d = dataFor("acg", "all");
  expect(performanceSeries(d, "pnl").values.at(-1)).toBeCloseTo(d.stats.net, 2);
  expect(performanceSeries(d, "growth").values.at(-1)).toBeCloseTo(d.stageReturn!, 6);
  const balance = performanceSeries(d, "balance");
  expect(balance.values.at(-1)).toBeCloseTo(52040, 2);
  expect(balance.equity?.at(-1)).toBeCloseTo(51840, 2);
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
