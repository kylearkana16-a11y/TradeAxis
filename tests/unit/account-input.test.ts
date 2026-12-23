import { describe, expect, test } from "vitest";
import { accountData } from "@/lib/finance/account";
import { liveFunding, propCash } from "@/lib/finance/cash";
import { exactMoney, firmKey, parseAccountFields, parseFirmFields, toAccount, type AccountRecord } from "@/lib/accounts/account-input";

const TODAY = "2026-12-23";
const prop = {
  type: "Prop Evaluation",
  provider: "  Alpha   Capital ",
  label: "Alpha Pro 50K",
  login: "87041026",
  server: "Alpha-Server",
  status: "Created",
  size: "50000",
  openedOn: "2026-12-20",
  openingBalance: "",
};

describe("exact money", () => {
  test("keeps every digit as text and never goes through a float", () => {
    expect(exactMoney("0.1")).toBe("0.10");
    expect(exactMoney("123456789012345678.99")).toBe("123456789012345678.99");
    expect(exactMoney("0007")).toBe("7.00");
    expect(exactMoney(" 25.5 ")).toBe("25.50");
  });

  test("refuses negatives, a third decimal, exponents and too many digits", () => {
    for (const bad of ["-1", "1.005", "1e5", "1234567890123456789", "", "abc", "1,000"]) expect(exactMoney(bad), bad).toBeNull();
  });
});

describe("account fields on the server", () => {
  test("a prop account keeps its allocation as exact text, tidies names and keys the server", () => {
    const parsed = parseAccountFields(prop, TODAY);
    expect(parsed).toEqual({
      value: {
        type: "Prop Evaluation",
        providerName: "Alpha Capital",
        label: "Alpha Pro 50K",
        login: "87041026",
        server: "Alpha-Server",
        serverKey: "alpha-server",
        status: "Created",
        size: "50000.00",
        openedOn: "2026-12-20",
        openingBalance: null,
        environment: "real",
        stage: null,
        currency: null,
      },
    });
  });

  test("a live account has no allocation, and a missing opening balance stays missing, not zero", () => {
    const parsed = parseAccountFields({ ...prop, type: "Personal Live", size: "99999" }, TODAY);
    expect("value" in parsed && parsed.value).toMatchObject({ size: null, openingBalance: null });
    const zero = parseAccountFields({ ...prop, type: "Personal Live", openingBalance: "0" }, TODAY);
    expect("value" in zero && zero.value.openingBalance).toBe("0.00");
  });

  test("refuses what the database would refuse, and more", () => {
    const cases: Record<string, unknown> = {
      type: { ...prop, type: "Demo" },
      status: { ...prop, status: "Deleted" },
      login: { ...prop, login: "12a" },
      size: { ...prop, size: "0" },
      negative: { ...prop, size: "-5" },
      decimals: { ...prop, size: "1.234" },
      opening: { ...prop, openingBalance: "-1" },
      future: { ...prop, openedOn: "2026-12-24" },
      date: { ...prop, openedOn: "2026-02-30" },
      empty: { ...prop, label: "   " },
      long: { ...prop, label: "x".repeat(81) },
      currency: { ...prop, currency: "XYZ" },
      lowercase: { ...prop, currency: "eur" },
      nothing: null,
    };
    for (const [name, raw] of Object.entries(cases)) expect("error" in parseAccountFields(raw, TODAY), name).toBe(true);
  });

  test("reads only the known fields, so no workspace, owner or id can be passed in", () => {
    const parsed = parseAccountFields({ ...prop, workspaceId: "w", ownerId: "o", id: "i", propFirmId: "f" }, TODAY);
    expect("value" in parsed && Object.keys(parsed.value).sort()).toEqual(
      ["currency", "environment", "label", "login", "openedOn", "openingBalance", "providerName", "server", "serverKey", "size", "stage", "status", "type"],
    );
  });
});

describe("prop firm fields", () => {
  test("names that differ in case or spacing share one key; the code defaults to initials", () => {
    expect(firmKey(" Alpha  CAPITAL ")).toBe(firmKey("alpha capital"));
    expect(parseFirmFields({ name: "Alpha Capital Group", code: "" })).toEqual({
      value: { name: "Alpha Capital Group", nameKey: "alpha capital group", code: "ACG" },
    });
    expect("error" in parseFirmFields({ name: "X", code: "TOOLONG" })).toBe(true);
    expect("error" in parseFirmFields({ name: " ", code: "" })).toBe(true);
  });
});

describe("saved account in the UI", () => {
  const record: AccountRecord = {
    id: "a1", propFirmId: "f1", providerName: "Alpha", broker: "Alpha", label: "L", code: "A", type: "Prop Funded", status: "Active",
    size: "100000.00", login: "1", server: "S", platform: "MT5", openedOn: null, openingBalance: null, createdOn: "2026-12-23",
    archivedOn: null, environment: "real", stage: null, currency: "USD", connection: { method: "manual", status: "never", lastSuccessAt: null },
  };

  test("allocation is not balance or equity, and no balance is invented", () => {
    const account = toAccount(record);
    expect(account).toMatchObject({ size: 100000, balance: null, equity: null, observedAt: null, openingBalance: null, firmId: "f1" });
    expect(account.archivedAt).toBeUndefined();
    expect(toAccount({ ...record, archivedOn: "2026-12-23" }).archivedAt).toBe("2026-12-23");
  });

  test("an opening balance and an allocation create no profit, cash, fee or ledger record", () => {
    for (const account of [
      toAccount(record),
      toAccount({ ...record, type: "Personal Live", propFirmId: null, size: null, openingBalance: "5000.00" }),
    ]) {
      const data = accountData(account, { trades: [], cash: [], period: "all" });
      expect(data.stats.net).toBe(0);
      expect(data.allTrades).toEqual([]);
      expect(data.cash).toEqual([]);
      expect(data.floating).toBeNull();
      expect(propCash([])).toEqual(data.prop);
      expect(liveFunding([])).toEqual(data.live);
    }
  });
});
