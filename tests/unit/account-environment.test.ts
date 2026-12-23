import { describe, expect, test } from "vitest";
import { parseAccountFields, toAccount, type AccountRecord } from "@/lib/accounts/account-input";
import { buildAccountEdit } from "@/lib/accounts/edit-account";
import { connectionLabel, fromStageChoice, isDemo, stageChoiceOf } from "@/lib/accounts/environment";
import { buildManualAccount } from "@/lib/accounts/manual-account";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import { monthlyValues } from "@/lib/analytics/monthly";
import type { Account } from "@/lib/domain/types";
import { accountChoices, accountsInScope, cashInScope } from "@/lib/finance/scope";
import { overviewData } from "@/lib/finance/overview";
import { fixtureAccounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const TODAY = "2026-12-23";
const fields = { type: "Prop Evaluation", provider: "Alpha Capital Group", label: "ACG Free Trial 50K", login: "1", server: "S", status: "Created", size: "50000", openedOn: "", openingBalance: "" };

describe("environment and Free Trial rules", () => {
  test("the server accepts a demo Free Trial and defaults to real", () => {
    const trial = parseAccountFields({ ...fields, environment: "demo", stage: "Free Trial" }, TODAY);
    expect(trial).toMatchObject({ value: { type: "Prop Evaluation", environment: "demo", stage: "Free Trial" } });
    expect(parseAccountFields(fields, TODAY)).toMatchObject({ value: { environment: "real", stage: null } });
  });

  test("a Free Trial must be a demo evaluation, and unknown values are refused", () => {
    const refused = [
      { ...fields, environment: "real", stage: "Free Trial" },
      { ...fields, type: "Prop Funded", environment: "demo", stage: "Free Trial" },
      { ...fields, environment: "paper" },
      { ...fields, environment: "demo", stage: "Phase 9" },
    ];
    for (const raw of refused) expect("error" in parseAccountFields(raw, TODAY)).toBe(true);
  });

  test("stage choices map to the stored type and stage", () => {
    expect(fromStageChoice("Free Trial")).toEqual({ type: "Prop Evaluation", stage: "Free Trial" });
    expect(fromStageChoice("Prop Funded")).toEqual({ type: "Prop Funded", stage: null });
    expect(fromStageChoice("Personal Live")).toBeNull();
    expect(stageChoiceOf({ type: "Prop Evaluation", stage: "Free Trial" })).toBe("Free Trial");
  });

  test("editing keeps the id and switches a Free Trial to a demo stage only", () => {
    const account: Account = { ...fixtureAccounts[1], environment: "demo", stage: "Free Trial" };
    const base = { provider: account.name, label: account.label, login: account.login, server: account.server, status: account.status, size: "50000" };
    const kept = buildAccountEdit({ ...base, stage: "Free Trial" }, account, fixtureAccounts);
    expect(kept).toMatchObject({ edit: { type: "Prop Evaluation", stage: "Free Trial", environment: "demo" } });
    expect("error" in buildAccountEdit({ ...base, stage: "Free Trial", environment: "real" }, account, fixtureAccounts)).toBe(true);
    expect(buildAccountEdit({ ...base, stage: "Prop Funded", environment: "real" }, account, fixtureAccounts)).toMatchObject({
      edit: { type: "Prop Funded", stage: null, environment: "real" },
    });
  });

  test("the setup form builds a demo Free Trial without any balance", () => {
    const input = { type: "prop" as const, provider: "ACG", name: "Trial", login: "9", server: "S", date: TODAY, stage: "Free Trial" as const, size: "50000", deposit: "", feeType: "Evaluation fee", fee: "" };
    const built = buildManualAccount({ ...input, environment: "demo" }, [], (p) => `${p}-1`);
    expect(built).toMatchObject({ account: { type: "Prop Evaluation", stage: "Free Trial", environment: "demo", balance: null, equity: null } });
    expect("error" in buildManualAccount(input, [], (p) => `${p}-1`)).toBe(true);
  });
});

describe("connection status is separate from lifecycle status", () => {
  const record: AccountRecord = {
    id: "a1", propFirmId: "f1", providerName: "ACG", broker: "ACG", label: "L", code: "A", type: "Prop Evaluation", status: "Active",
    size: "50000.00", login: "1", server: "S", platform: "MT5", openedOn: null, openingBalance: null, createdOn: TODAY, archivedOn: null,
    environment: "demo", stage: "Free Trial", currency: "USD", connection: { method: "manual", status: "never", lastSuccessAt: null },
  };

  test("an active manual account is still Manual / Not connected", () => {
    const account = toAccount(record);
    expect(account).toMatchObject({ status: "Active", environment: "demo", stage: "Free Trial", balance: null, equity: null });
    expect(connectionLabel(account)).toEqual({ label: "Manual / Not connected", synced: false });
  });

  test("only a synchronization that succeeded reads as connected", () => {
    const at = (status: "current" | "error" | "revoked", lastSuccessAt: string | null) => connectionLabel({ connection: { method: "agent", status, lastSuccessAt } });
    expect(at("current", null).synced).toBe(false);
    expect(at("revoked", "2026-12-23T00:00:00Z").synced).toBe(false);
    expect(at("current", "2026-12-23T00:00:00Z")).toEqual({ label: "Synchronized", synced: true });
    expect(connectionLabel({})).toEqual({ label: "Not connected", synced: false });
  });
});

describe("demo results stay out of real portfolio totals", () => {
  const demoId = fixtureAccounts[1].id;
  const accounts = fixtureAccounts.map((a) => (a.id === demoId ? { ...a, environment: "demo" as const } : a));
  const withoutDemo = { accounts: fixtureAccounts.filter((a) => a.id !== demoId), trades, cash };

  test("groups leave the demo account out; choices and the account alone keep it", () => {
    for (const scope of ["all", "prop"]) {
      expect(accountsInScope(accounts, scope).some(isDemo)).toBe(false);
      expect(accountChoices(accounts, scope).some(isDemo)).toBe(true);
    }
    expect(accountsInScope(accounts, demoId).map((a) => a.id)).toEqual([demoId]);
    expect(cashInScope(cash, accounts, "all").some((r) => r.account === demoId)).toBe(false);
  });

  test("Overview and monthly totals equal the portfolio without the demo account", () => {
    const input = { trades, cash, period: "all" as const, accountId: "all" };
    for (const type of ["all", "prop"] as const) {
      const real = overviewData({ ...input, accounts, type });
      const expected = overviewData({ ...input, ...withoutDemo, type });
      expect(real.stats.net).toBe(expected.stats.net);
      expect(real.stats.count).toBe(expected.stats.count);
      expect(real.summary.net).toBe(expected.summary.net);
      // The Real view offers real accounts only; the demo account is chosen under Demo.
      expect(real.choices.some((a) => a.id === demoId)).toBe(false);
      const month = (data: { accounts: readonly Account[] }) => monthlyValues("net", 2026, { ...data, trades, cash, scope: type, type })[11].value;
      expect(month({ accounts })).toBe(month(withoutDemo));
    }
  });

  test("the demo account on its own shows its own results", () => {
    const own = overviewData({ accounts, trades, cash, period: "all", type: "prop", accountId: demoId, environment: "demo" });
    expect(own.selected).toBe(demoId);
    expect(own.stats.count).toBe(trades.filter((t) => t.account === demoId).length);
  });
});

describe("environment filter: Real (default), Demo, All", () => {
  const demoId = fixtureAccounts[1].id;
  const accounts = fixtureAccounts.map((a) => (a.id === demoId ? { ...a, environment: "demo" as const } : a));
  const demoTrades = trades.filter((t) => t.account === demoId);
  const base = { accounts, trades, cash, period: "all" as const, accountId: "all", type: "all" as const };

  test("Real excludes demo, Demo shows only demo, All has both", () => {
    const real = overviewData(base);
    const demo = overviewData({ ...base, environment: "demo" });
    const all = overviewData({ ...base, environment: "all" });
    expect(real.stats.count + demo.stats.count).toBe(all.stats.count);
    expect(demo.stats.count).toBe(demoTrades.length);
    expect(demo.choices.map((a) => a.id)).toEqual([demoId]);
    expect(real.choices.some(isDemo)).toBe(false);
    expect(all.choices).toHaveLength(accounts.length);
    expect([real.simulated, demo.simulated, all.simulated]).toEqual([false, true, true]);
    expect([real.mixed, demo.mixed, all.mixed]).toEqual([false, false, true]);
  });

  test("virtual capital never enters real cash, whatever the environment", () => {
    const real = overviewData(base);
    for (const environment of ["demo", "all"] as const) {
      const other = overviewData({ ...base, environment });
      expect(other.summary).toEqual(real.summary);
      expect(other.cash).toEqual(real.cash);
    }
  });

  test("All never combines demo and real capital: returns and balance are unavailable, P&L is not", () => {
    const all = overviewData({ ...base, environment: "all" });
    expect(all.chart("growth").value).toBeNull();
    expect(all.chart("balance").value).toBeNull();
    expect(all.chart("balance").unavailable).toBe(UNAVAILABLE.mixedEnvironments);
    expect(all.chart("growth").unavailable).toBe(UNAVAILABLE.mixedEnvironments);
    const input = { accounts, trades, cash, scope: "all", type: "all" as const, environment: "all" as const };
    expect(monthlyValues("gain", 2026, input).every((m) => m.value === null)).toBe(true);
    expect(monthlyValues("net", 2026, input)[11].value).toBe(monthlyValues("net", 2026, { ...input, environment: "real" })[11].value! + (monthlyValues("net", 2026, { ...input, environment: "demo" })[11].value ?? 0));
  });
});
