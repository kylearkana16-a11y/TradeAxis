import { expect, test } from "vitest";
import { accountLinks, deletePhrase, hasLinks } from "@/lib/accounts/account-links";
import { buildAccountEdit, type AccountEditInput } from "@/lib/accounts/edit-account";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const account = (id: string) => accounts.find((a) => a.id === id)!;
const data = { trades, cash, certificates: [], journal: {} };
const input: AccountEditInput = {
  provider: "Alpha Capital Group", label: "Alpha Pro 50K", login: "87041026", server: "ACG-Demo (sample)",
  status: "Active", stage: "Prop Funded", size: "50000",
};
const edit = (patch: Partial<AccountEditInput> = {}, id = "acg") => buildAccountEdit({ ...input, ...patch }, account(id), accounts);

test("linked records are counted per account and kind", () => {
  expect(accountLinks("acg", data)).toEqual({ trades: 15, financialRecords: 4, certificates: 0, journalRecords: 0 });
  const note = { notes: "x", lesson: "", images: [] };
  const journal = { "T-1001": note, "T-1002": note, "T-1004": { notes: "", lesson: "", images: [] } };
  expect(accountLinks("acg", { ...data, journal }).journalRecords).toBe(1);
  expect(hasLinks(accountLinks("unused", data))).toBe(false);
  const certificates = [{ id: "c", title: "", type: "", account: "unused", date: "", notes: "", filename: "", mime: "", data: "" }];
  expect(hasLinks(accountLinks("unused", { ...data, certificates }))).toBe(true);
});

test("the confirmation phrase names the account", () => {
  expect(deletePhrase(account("acg"))).toBe("DELETE Alpha Pro 50K");
});

test("an edit changes identity fields and never balances", () => {
  expect(edit()).toEqual({
    edit: {
      name: "Alpha Capital Group", broker: "Alpha Capital Group", code: "ACG", label: "Alpha Pro 50K", login: "87041026",
      server: "ACG-Demo (sample)", status: "Active", type: "Prop Funded", size: 50000,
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
