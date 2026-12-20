import { expect, test } from "vitest";
import { buildCertificate, filterCertificates, type CertificateInput } from "@/lib/certificates";
import type { Certificate, Trade } from "@/lib/domain/types";
import { toCsv } from "@/lib/files";
import { defaultAssignments } from "@/lib/finance/attribution";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureStrategies as strategies } from "@/lib/fixtures/strategies";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";
import { decodeCsv, mappingError, newTrades, parseCsv, reviewImport, suggestMapping } from "@/lib/imports";
import { maskLogin, reportCsv, reportData, type ReportSettings } from "@/lib/reports";

const acg = accounts[0];
const PDF = "data:application/pdf;base64,JVBERi0xLjQK";
const base = { title: "Funded", type: "Funded account certificate", account: "acg", date: "2026-12-01", notes: "" };
const certificate = (patch: Partial<Certificate> = {}): Certificate => ({
  ...base,
  id: "C-1",
  filename: "a.pdf",
  mime: "application/pdf",
  data: PDF,
  ...patch,
});

test("certificates need complete fields, an accepted type and matching content", async () => {
  const pdf = (content: BlobPart) => new File([content], "a.pdf", { type: "application/pdf" });
  const build = (patch: Partial<CertificateInput> = {}, data = PDF) =>
    buildCertificate({ ...base, file: pdf("%PDF-1.4"), ...patch }, accounts, (p) => `${p}-1`, async () => data);
  expect(await build()).toEqual({ certificate: certificate() });
  for (const patch of [{ title: "" }, { date: "2026-02-30" }, { account: "missing" }, { type: "Other" }, { file: null }]) {
    expect(await build(patch)).toEqual({ error: "Complete the required fields." });
  }
  const limit = { error: "Choose a valid image or PDF up to 3 MB." };
  expect(await build({ file: new File(["x"], "a.svg", { type: "image/svg+xml" }) })).toEqual(limit);
  expect(await build({ file: pdf(new Uint8Array(3 * 1024 * 1024 + 1)) })).toEqual(limit);
  expect(await build({}, "data:application/pdf;base64,PGh0bWw+")).toEqual({ error: "The file content is not a valid image or PDF." });
});

test("certificate filters combine account and type", () => {
  const all = [certificate(), certificate({ id: "C-2", type: "Payout certificate" }), certificate({ id: "C-3", account: "edge" })];
  const ids = (account: string, type: string) => filterCertificates(all, account, type).map((c) => c.id);
  expect(ids("all", "all")).toEqual(["C-1", "C-2", "C-3"]);
  expect(ids("acg", "Payout certificate")).toEqual(["C-2"]);
  expect(ids("edge", "Payout certificate")).toEqual([]);
});

const workspace = { accounts, trades, strategies, assignments: defaultAssignments(accounts, trades), certificates: [certificate()] };
const settings: ReportSettings = {
  type: "portfolio",
  firm: "all",
  accountType: "all",
  category: "all",
  group: "all",
  status: "all",
  deductibility: "all",
  currency: "USD",
  scope: "all",
  from: "2026-12-01",
  to: "2026-12-19",
  strategyId: "all",
  maskLogins: true,
  includeTrades: false,
  includeCertificates: false,
};
const report = (patch: Partial<ReportSettings> = {}, data = workspace) => reportData(data, { ...settings, ...patch })!;

test("report follows account, date and strategy filters", () => {
  expect(report().stats.count).toBe(42);
  expect(report({ from: "2026-11-01" }).months.map((m) => m.name)).toEqual(["2026-11", "2026-12"]);
  expect(report({ scope: "acg" }).stats.net).toBe(868.68);
  expect(report({ scope: "prop" }).accounts.map((a) => a.account.id)).toEqual(["acg", "eval", "old", "edge"]);
  expect(new Set(report({ from: "2026-12-03", to: "2026-12-03" }).trades.map((t) => t.date))).toEqual(new Set(["2026-12-03"]));
  expect(new Set(report({ strategyId: "snr" }).trades.map((t) => t.strategyId))).toEqual(new Set(["snr"]));
  expect(report({ from: "2026-12-19", to: "2026-12-01" })).toBeNull();
  expect(report({ to: "" })).toBeNull();
});

test("report includes certificates only on request and for accounts in scope", () => {
  expect(report().certificates).toEqual([]);
  expect(report({ includeCertificates: true }).certificates).toHaveLength(1);
  expect(report({ includeCertificates: true, scope: "edge" }).certificates).toEqual([]);
});

test("report masks logins and labels its CSV as unverified", () => {
  expect(maskLogin("87041026")).toBe("••••1026");
  expect(maskLogin("1234")).toBe("••••");
  const csv = toCsv(reportCsv(report(), settings));
  expect(csv).not.toContain("87041026");
  expect(csv).toContain('"SYNTHETIC_NOT_VERIFIED","2026-12-01","2026-12-19","Alpha Pro 50K","••••1026","Prop Funded","Active","USD","12"');
  expect(reportCsv(report({ maskLogins: false }), settings)[1]).toContain("87041026");
  const imported: Trade = { ...trades[0], id: "9", ticket: "9" };
  expect(reportCsv(report({}, { ...workspace, trades: [...trades, imported] }), settings)[1][0]).toBe("SYNTHETIC_AND_IMPORTED_NOT_VERIFIED");
});

const review = (lines: string[], header = "Date,Ticket,Symbol,Side,Net P&L,Fees") => {
  const file = parseCsv([header, ...lines].join("\n"));
  if ("error" in file) throw new Error(file.error);
  return reviewImport(file, suggestMapping(file.headers), acg, trades);
};

test("CSV parsing handles quotes, separators, encodings and bad files", () => {
  expect(parseCsv('\uFEFFa;b\r\n"x;""1""\nz";2\r\n\r\n3;4')).toEqual({
    headers: ["a", "b"],
    rows: [
      { line: 2, cells: ['x;"1"\nz', "2"] },
      { line: 5, cells: ["3", "4"] },
    ],
  });
  expect(decodeCsv(new Uint8Array([0xff, 0xfe, 0x61, 0, 0x2c, 0]).buffer)).toBe("a,");
  expect(() => decodeCsv(new Uint8Array([0x61, 0xff, 0xff]).buffer)).toThrow();
  for (const bad of ["", "a,b", '""\n""', 'a,b\n"1,2', `a,b\n${"1,2\n".repeat(2001)}`]) expect(parseCsv(bad)).toHaveProperty("error");
});

test("mapping never guesses ambiguous columns", () => {
  const mt5 = suggestMapping(["Time", "Position", "Symbol", "Type", "Time", "Profit"]);
  expect(mt5).toMatchObject({ date: null, ticket: 1, symbol: 2, direction: 3, net: null });
  expect(mappingError(mt5)).toBe("Choose a column for: Close date, Net P&L (after costs).");
  expect(mappingError({ ...mt5, date: 0, net: 0 })).toBe("Each column can be used for one field only.");
  expect(mappingError({ ...mt5, date: 4, net: 5 })).toBeNull();
});

test("review validates each row without rounding or guessing", () => {
  const rows = review([
    "2026.12.03 14:22:05,5001,XAUUSD,buy,-12.50,3.2",
    "03/12/2026,5002,XAUUSD,buy,1,0",
    "2026-12-20,5003,XAUUSD,buy,1,0",
    "2026-12-03,constructor,XAUUSD,buy,1,0",
    '2026-12-03,5004,XAUUSD,balance,"1,200.00",-3',
    "2026-12-03,5005,XAUUSD,sell,1.234,",
    "2026-12-03,5006,XAUUSD",
    "2026-12-03,5007,XAUUSD,sell,0,",
  ]);
  expect(rows.map((r) => r.status)).toEqual(["ready", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "ready"]);
  expect(rows[0].draft).toEqual({
    date: "2026-12-03",
    account: "acg",
    symbol: "XAUUSD",
    direction: "Buy",
    net: -12.5,
    fees: 3.2,
    ticket: "5001",
  });
  expect(rows[4].note).toContain("Side must be buy or sell. Net P&L must be a plain number");
  expect(rows[4].note).toContain("Execution costs must be zero or more");
  expect(rows[6].note).toBe("Expected 6 columns, found 3.");
  expect(rows[7].draft?.fees).toBeNull();
});

test("optional checks reject other accounts and currencies", () => {
  const rows = review(
    ["2026-12-03,1,X1,buy,1,87041026,USD", "2026-12-03,2,X1,buy,1,87041285,USD", "2026-12-03,3,X1,buy,1,87041026,EUR"],
    "Date,Ticket,Symbol,Side,Net P&L,Login,Currency",
  );
  expect(rows.map((r) => r.note)).toEqual(["", "Row belongs to a different account.", "Currency is not USD."]);
});

test("duplicates are flagged and never added or overwritten", () => {
  const rows = review([
    "2026-12-01,T-1001,XAUUSD,Buy,180,3.2",
    "2026-12-01,t-1001,XAUUSD,Buy,999,3.2",
    "2026-12-01,7001,XAUUSD,Buy,180.00,3.2",
    "2026-12-02,7002,EURUSD,Sell,10,1",
    "2026-12-02,7002,EURUSD,Sell,11,1",
    "2026-12-02,T-1002,EURUSD,Sell,12,1",
  ]);
  expect(rows.map((r) => r.status)).toEqual(["duplicate", "duplicate", "possible", "ready", "duplicate", "ready"]);
  expect(rows[1].note).toContain("The recorded trade is kept.");
  const drafts = rows.flatMap((r) => r.draft ?? []);
  const added = newTrades(drafts, trades);
  // T-1002 belongs to another account, so the ticket is new here but needs its own id.
  expect(added.map((t) => [t.id, t.net])).toEqual([["7001", 180], ["7002", 10], ["T-1002-2", 12]]);
  expect(added.every((t) => t.strategyId === null)).toBe(true);
  expect(newTrades(drafts, [...trades, ...added])).toEqual([]);
});

test("unknown costs make the total unknown instead of zero", () => {
  expect(tradeStats([{ ...trades[0], fees: null }, trades[1]]).fees).toBeNull();
  expect(tradeStats(trades.slice(0, 2)).fees).toBe(6.4);
});
