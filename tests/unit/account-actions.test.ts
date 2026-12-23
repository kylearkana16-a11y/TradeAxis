import { expect, test } from "vitest";
import { accountLinks, deletePhrase, sameLinks } from "@/lib/accounts/account-links";
import { cascadeDelete, dropDeleted } from "@/lib/accounts/delete-account";
import { buildAccountEdit, type AccountEditInput } from "@/lib/accounts/edit-account";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const account = (id: string) => accounts.find((a) => a.id === id)!;
const data = { trades, cash, certificates: [], journal: {}, goals: [] };
const input: AccountEditInput = {
  provider: "Alpha Capital Group", label: "Alpha Pro 50K", login: "87041026", server: "ACG-Demo (sample)",
  status: "Active", stage: "Prop Funded", size: "50000",
};
const edit = (patch: Partial<AccountEditInput> = {}, id = "acg") => buildAccountEdit({ ...input, ...patch }, account(id), accounts);

test("linked records are counted per account and kind", () => {
  expect(accountLinks("acg", data)).toEqual({ trades: 15, financialRecords: 4, certificates: 0, journalRecords: 0, goals: 0, generalExpenses: 0 });
  expect(accountLinks("personal", data)).toMatchObject({ financialRecords: 1, generalExpenses: 1 });
  const note = { notes: "x", lesson: "", images: [] };
  const journal = { "T-1001": note, "T-1002": note, "T-1004": { notes: "", lesson: "", images: [] } };
  expect(accountLinks("acg", { ...data, journal }).journalRecords).toBe(1);
  const certificates = [{ id: "c", title: "", type: "", account: "unused", date: "", notes: "", filename: "", mime: "", data: "" }];
  expect(sameLinks(accountLinks("unused", data), accountLinks("unused", { ...data, certificates }))).toBe(false);
  expect(sameLinks(accountLinks("unused", data), accountLinks("unused", data))).toBe(true);
});

test("a permanent deletion removes what only the account owns and nothing else", () => {
  const note = { notes: "x", lesson: "", images: [] };
  const certificate = (id: string, owner: string) => ({ id, title: "", type: "", account: owner, date: "", notes: "", filename: "", mime: "", data: "" });
  const own = { ...cash[0], id: "M-1", account: "personal" };
  const software = { ...own, id: "M-2", group: "overhead" as const };
  const stored = {
    accounts: [{ ...account("acg"), id: "mine" }],
    accountEdits: { personal: edit({}, "acg") as never, acg: {} as never },
    archived: { personal: "2026-12-19", acg: "2026-12-19" },
    deletedAccounts: [],
    cash: [own, software, { ...own, id: "M-3", account: "acg" }],
    // A sample record the owner moved to this account must not fall back to its original one.
    cashEdits: { "C-2": { ...cash[1], account: "personal" }, "C-3": { ...cash[2], amount: 1 } },
    deletedCash: ["C-4"],
    settlements: { "M-1": [{ receivedDate: "2026-12-19" }], "C-8": [{ receivedDate: "2026-12-19" }] },
    trades: [{ ...trades[0], id: "I-1", account: "personal" }, { ...trades[0], id: "I-2", account: "acg" }],
    assignments: { personal: ["snr"], acg: ["snr"] },
    attribution: { "T-1003": "crt", "I-1": "crt", "T-1001": "crt" },
    tradeRisks: { "T-1003": { initialRisk: 1, plannedRr: null }, "T-1001": { initialRisk: 1, plannedRr: null } },
    journal: { "T-1003": note, "T-1001": note },
    certificates: [certificate("c1", "personal"), certificate("c2", "acg")],
    goals: ["personal", "acg", "all", "strategy:snr"].map((scope) => ({ id: scope, kind: "profit" as const, scope, target: 1, from: "2026-12-01", to: "2026-12-31" })),
  };
  const left = cascadeDelete("personal", stored, { accounts, trades, cash });
  expect(left.goals.map((g) => g.scope)).toEqual(["acg", "all", "strategy:snr"]);
  expect(left.deletedAccounts).toEqual(["personal"]);
  expect(left.accounts).toEqual(stored.accounts);
  expect(left.cash).toEqual([{ ...software, account: "" }, stored.cash[2]]);
  expect(Object.keys(left.cashEdits)).toEqual(["C-3"]);
  expect(left.deletedCash).toEqual(["C-4", "C-2", "C-9"]);
  expect(left.trades.map((t) => t.id)).toEqual(["I-2"]);
  expect(left.certificates.map((c) => c.id)).toEqual(["c2"]);
  for (const [map, key] of [["accountEdits", "acg"], ["archived", "acg"], ["assignments", "acg"], ["settlements", "C-8"], ["attribution", "T-1001"], ["tradeRisks", "T-1001"], ["journal", "T-1001"]] as const) {
    expect(Object.keys(left[map]), map).toEqual([key]);
  }
  // Sample records stay out after a reload; the linked general expense survives without its link.
  const sampleCash = dropDeleted(cash, left.deletedAccounts);
  expect(sampleCash).toHaveLength(cash.length - 1);
  expect(sampleCash.find((r) => r.kind === "TradingView")?.account).toBe("");
  expect(dropDeleted(trades, left.deletedAccounts).some((t) => t.account === "personal")).toBe(false);
  expect(cascadeDelete("mine", stored, { accounts, trades, cash }).deletedAccounts).toEqual([]);
});

test("the confirmation phrase names the account", () => {
  expect(deletePhrase(account("acg"))).toBe("DELETE Alpha Pro 50K");
});

test("an edit changes identity fields and never balances", () => {
  expect(edit()).toEqual({
    edit: {
      name: "Alpha Capital Group", broker: "Alpha Capital Group", code: "ACG", label: "Alpha Pro 50K", login: "87041026",
      server: "ACG-Demo (sample)", status: "Active", type: "Prop Funded", size: 50000, environment: "real", stage: null,
    },
  });
  expect(edit({ provider: "New Prop Firm" })).toMatchObject({ edit: { name: "New Prop Firm", broker: "New Prop Firm", code: "NPF" } });
  expect(edit({ login: "15048291", server: "Example-Live (sample)", stage: "Prop Funded", size: "9" }, "personal")).toMatchObject({
    edit: { type: "Personal Live", size: null, broker: "Example Broker", code: "MT5" },
  });
});

test("invalid and duplicate edits are rejected", () => {
  for (const patch of [{ provider: "" }, { label: "" }, { server: "" }, { login: "12a" }, { status: "Closed" }, { stage: "" }, { size: "0" }, { size: "x" }]) {
    expect(edit(patch)).toHaveProperty("error");
  }
  expect(edit({ login: "87041285", server: "acg-demo (SAMPLE)" })).toEqual({ error: "A matching MT5 account number and server already exists." });
});
