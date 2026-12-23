import { afterEach, describe, expect, test, vi } from "vitest";
import { accountReturns, balanceHistory, portfolioReturns } from "@/lib/analytics/returns";
import type { Account, CashRecord, ExchangeRate, Settlements, Trade } from "@/lib/domain/types";
import { convertAmount, fitsMinorUnits, formatRate, minorUnits, parseRate } from "@/lib/finance/currency";
import { conversionGaps, convert, followingRate, rateBook, toReportingCash, toReportingTrades } from "@/lib/finance/fx";
import { buildGeneralRecord } from "@/lib/finance/general";
import { summarizeR, realizedR } from "@/lib/finance/r-multiple";
import { applyReportingCurrency } from "@/lib/finance/reporting";
import { applySettlements } from "@/lib/finance/settlement";
import { deductibilityTotals, financialSummary } from "@/lib/finance/summary";
import { tradeStats } from "@/lib/finance/trading";
import { formatMoney, formatUsd, formatUsdAxis, formatUsdShort } from "@/lib/format";
import { buildReport, detailCsv } from "@/lib/report-builder";
import type { ReportSettings } from "@/lib/reports";

const settings = (patch: Partial<ReportSettings> = {}): ReportSettings => ({
  type: "portfolio", scope: "all", from: "2026-12-01", to: "2026-12-31", strategyId: "all", firm: "all", accountType: "all", category: "all",
  group: "all", status: "all", deductibility: "all", currency: "USD", maskLogins: true, includeTrades: true, includeCertificates: false, ...patch,
});

/** Illustrative fixed rates of synthetic fixtures, never market values. */
let seq = 0;
const rate = (base: string, quote: string, date: string, value: string, extra: Partial<ExchangeRate> = {}): ExchangeRate => ({
  id: `rate-${++seq}`, base, quote, date, rate: parseRate(value)!, source: "Test fixture", createdAt: `2026-12-01T00:00:0${seq % 10}Z`, ...extra,
});
const expense = (id: string, amount: number, currency: string, date = "2026-12-10", extra: Partial<CashRecord> = {}): CashRecord => ({
  id, date, account: "", kind: "Trading software", group: "overhead", amount, currency, status: "Paid", source: "Manual", ...extra,
});
const account = (id: string, currency = "USD", extra: Partial<Account> = {}): Account => ({
  id, name: "Firm", label: id, type: "Prop Funded", status: "Active", size: 10000, equity: null, balance: null, code: "F", login: "1", broker: "B",
  server: "S", platform: "MT5", observedAt: null, environment: "real", currency, ...extra,
});
const trade = (id: string, accountId: string, net: number, date = "2026-12-10", extra: Partial<Trade> = {}): Trade => ({
  id, date, account: accountId, symbol: "EURUSD", strategyId: null, direction: "Buy", net, fees: 0, ...extra,
});
const DAY = "2026-12-10";

afterEach(() => {
  applyReportingCurrency("USD");
  vi.unstubAllGlobals();
});

describe("conversion arithmetic and the quote convention", () => {
  test("A basic: PHP 1500 at 0.0175 USD/PHP is USD 26.25", () => {
    const book = rateBook([rate("PHP", "USD", DAY, "0.0175")]);
    expect(convert(book, 1500, "PHP", "USD", DAY)).toMatchObject({ status: "converted", amount: 26.25, rate: "0.0175000000" });
  });

  test("B same currency: USD 100 to USD uses exactly 1 and needs no rate", () => {
    expect(convert(rateBook([]), 100, "USD", "USD", DAY)).toMatchObject({ status: "same", amount: 100, rate: "1" });
  });

  test("C foreign expense: EUR 100 at 1.10 is USD 110", () => {
    const [record] = toReportingCash([expense("e1", 100, "EUR")], rateBook([rate("EUR", "USD", DAY, "1.10")]), "USD");
    expect(record).toMatchObject({ amount: 110, currency: "USD", fx: { status: "converted", originalAmount: 100, from: "EUR" } });
    expect(record.native).toMatchObject({ amount: 100, currency: "EUR" });
  });

  test("D historical protection: a later rate and a correction never move a locked conversion", () => {
    const original = rate("EUR", "USD", DAY, "1.10");
    const saved = expense("e1", 100, "EUR", DAY, { fxRateId: original.id });
    const later = rate("EUR", "USD", "2026-12-20", "1.20");
    expect(toReportingCash([saved], rateBook([original, later]), "USD")[0].amount).toBe(110);
    // The catalog rate of that day is corrected; the record keeps the rate it was saved with until the owner moves it.
    const corrected = rate("EUR", "USD", DAY, "1.30", { supersedes: original.id, reason: "typo" });
    const superseded = { ...original, supersededAt: "2026-12-21T00:00:00Z" };
    const [kept] = toReportingCash([saved], rateBook([superseded, corrected, later]), "USD");
    expect(kept).toMatchObject({ amount: 110, fx: { locked: true, rateId: original.id } });
    // An unlocked record of that day follows the active (corrected) rate.
    expect(toReportingCash([{ ...saved, fxRateId: undefined }], rateBook([superseded, corrected]), "USD")[0].amount).toBe(130);
  });

  test("E missing rate: EUR 100 stays EUR 100, converted N/A, the aggregate is disclosed as incomplete", () => {
    const [record] = toReportingCash([expense("e1", 100, "EUR")], rateBook([]), "USD");
    expect(record).toMatchObject({ amount: 100, currency: "EUR", fx: { status: "missing", amount: null } });
    expect(financialSummary([record], "USD")).toMatchObject({ excluded: 1 });
    expect(conversionGaps([record], (r) => r.currency!, (r) => -r.amount)).toEqual([{ currency: "EUR", count: 1, total: -100 }]);
    // Never today's rate or the nearest day: a rate of another day does not apply.
    expect(toReportingCash([expense("e1", 100, "EUR")], rateBook([rate("EUR", "USD", "2026-12-09", "1.1")]), "USD")[0].fx?.status).toBe("missing");
  });

  test("F mixed aggregate: USD 100 + EUR 100 at 1.10 + PHP 1500 at 0.0175 = USD 236.25", () => {
    const book = rateBook([rate("EUR", "USD", DAY, "1.10"), rate("PHP", "USD", DAY, "0.0175")]);
    const records = toReportingCash([expense("u", 100, "USD"), expense("e", 100, "EUR"), expense("p", 1500, "PHP")], book, "USD");
    const summary = financialSummary(records, "USD");
    expect(summary.excluded).toBe(0);
    expect(summary.general).toBe(236.25);
    expect(records.reduce((t, r) => t + r.amount, 0)).toBe(236.25);
  });

  test("G negative outcome: EUR −50 at 1.10 is USD −55, sign kept", () => {
    expect(convertAmount(-50, parseRate("1.10")!, "USD")).toBe(-55);
    const { converted } = toReportingTrades([trade("t1", "eur", -50)], [account("eur", "EUR")], rateBook([rate("EUR", "USD", DAY, "1.10")]), "USD");
    expect(converted[0]).toMatchObject({ net: -55, currency: "USD", native: { net: -50, currency: "EUR" } });
  });

  test("H realized R: EUR 150 net on EUR 50 risk is +3R in every reporting currency", () => {
    const t = trade("t1", "eur", 150, DAY, { initialRisk: 50, fees: 3, commission: 3 });
    const accounts = [account("eur", "EUR")];
    const rates = [rate("EUR", "USD", DAY, "1.0937"), rate("EUR", "JPY", DAY, "163.37"), rate("PHP", "EUR", DAY, "0.0161")];
    for (const to of ["EUR", "USD", "JPY", "PHP"]) {
      const { converted } = toReportingTrades([t], accounts, rateBook(rates), to);
      expect(realizedR(converted[0]), to).toBe(3);
      expect(summarizeR(converted), to).toMatchObject({ total: 3, covered: 1 });
    }
    // Costs are converted once with the same rate and stay inside the net.
    const usd = toReportingTrades([t], accounts, rateBook(rates), "USD").converted[0];
    expect(usd).toMatchObject({ net: 164.06, fees: 3.28, commission: 3.28, initialRisk: 54.69 });
  });

  test("I partial deductibility: EUR 100 with EUR 40 deductible at 1.10 is USD 110 with USD 44 deductible", () => {
    const record = expense("e1", 100, "EUR", DAY, { deductibility: "partial", deductibleAmount: 40 });
    const [converted] = toReportingCash([record], rateBook([rate("EUR", "USD", DAY, "1.10")]), "USD");
    expect(converted).toMatchObject({ amount: 110, deductibleAmount: 44 });
    expect(deductibilityTotals([converted], "USD")).toMatchObject({ partial: 110, deductible: 44 });
    // A missing deductible part stays flagged, never inferred.
    const [unquantified] = toReportingCash([{ ...record, deductibleAmount: undefined }], rateBook([rate("EUR", "USD", DAY, "1.10")]), "USD");
    expect(unquantified.deductibleAmount).toBeUndefined();
  });
});

describe("payouts, reversals and reporting currency", () => {
  const pending: CashRecord = { id: "p1", date: "2026-12-01", account: "a1", kind: "Payout request", group: "pending", amount: 1000, status: "Pending", source: "Manual" };
  const settlements: Settlements = {
    p1: [
      { id: "r1", receivedDate: "2026-12-05", amount: 600 },
      { id: "r2", receivedDate: "2026-12-15", amount: 400 },
    ],
  };

  test("J partial receipts convert at their own receipt dates; USD payouts are unchanged in USD", () => {
    const usd = toReportingCash(applySettlements([pending], settlements), rateBook([]), "USD");
    expect(usd.filter((r) => r.group === "payout").map((r) => r.amount)).toEqual([600, 400]);
    // Reporting in EUR: 1 USD = 0.90 EUR on the 5th, 0.80 EUR on the 15th (inverse pairs entered as EUR→USD on purpose).
    const book = rateBook([rate("USD", "EUR", "2026-12-05", "0.90"), rate("EUR", "USD", "2026-12-15", "1.25")]);
    const eur = toReportingCash(applySettlements([pending], settlements), book, "EUR");
    const receipts = eur.filter((r) => r.group === "payout");
    expect(receipts.map((r) => [r.date, r.amount])).toEqual([["2026-12-05", 540], ["2026-12-15", 320]]);
    expect(receipts.reduce((t, r) => t + r.amount, 0)).toBe(860);
    expect(receipts[1].fx).toMatchObject({ inverse: true });
  });

  test("K recording-error reversal removes the receipt and its conversion; an actual return converts at the return date", () => {
    const book = rateBook([rate("USD", "EUR", "2026-12-05", "0.90"), rate("USD", "EUR", "2026-12-15", "0.80"), rate("USD", "EUR", "2026-12-20", "0.95")]);
    const error = { p1: [{ ...settlements.p1[0], reversal: { kind: "error" as const, reason: "typo", at: "2026-12-06T00:00:00Z" } }, settlements.p1[1]] };
    const afterError = toReportingCash(applySettlements([pending], error), book, "EUR").filter((r) => r.group === "payout");
    expect(afterError.map((r) => r.amount)).toEqual([320]);
    const returned = { p1: [{ ...settlements.p1[0], reversal: { kind: "returned" as const, reason: "bank", date: "2026-12-20", at: "2026-12-20T00:00:00Z" } }, settlements.p1[1]] };
    const afterReturn = toReportingCash(applySettlements([pending], returned), book, "EUR").filter((r) => r.group === "payout");
    expect(afterReturn.map((r) => [r.date, r.amount]).sort()).toEqual([["2026-12-05", 540], ["2026-12-15", 320], ["2026-12-20", -570]]);
  });

  test("L no double conversion: projecting converted records again changes nothing", () => {
    const book = rateBook([rate("EUR", "USD", DAY, "1.10")]);
    const once = toReportingCash([expense("e1", 100, "EUR")], book, "USD");
    const twice = toReportingCash(once, book, "USD");
    expect(twice[0].amount).toBe(110);
    expect(twice[0].native?.amount).toBe(100);
  });

  test("M reporting currency change: originals stay identical, the new currency uses its own dated rates", () => {
    const originals = [expense("e1", 100, "EUR"), expense("p1", 1500, "PHP")];
    const copy = structuredClone(originals);
    const rates = [rate("EUR", "USD", DAY, "1.10"), rate("PHP", "USD", DAY, "0.0175"), rate("PHP", "EUR", DAY, "0.016")];
    const usd = toReportingCash(originals, rateBook(rates), "USD");
    const eur = toReportingCash(originals, rateBook(rates), "EUR");
    expect(originals).toEqual(copy);
    expect(usd.map((r) => r.amount)).toEqual([110, 26.25]);
    expect(eur.map((r) => [r.currency, r.amount])).toEqual([["EUR", 100], ["EUR", 24]]);
    // A converted USD value is never relabelled: without a PHP→GBP rate the PHP record is not converted to GBP.
    expect(toReportingCash(originals, rateBook(rates), "GBP").map((r) => r.fx?.status)).toEqual(["missing", "missing"]);
  });

  test("O demo isolation: conversion keeps demo trades out of real totals", () => {
    const accounts = [account("real", "EUR"), account("demo", "EUR", { environment: "demo" })];
    const book = rateBook([rate("EUR", "USD", DAY, "1.10")]);
    const { converted } = toReportingTrades([trade("r", "real", 100), trade("d", "demo", 900)], accounts, book, "USD");
    const report = buildReport({ accounts, trades: converted, cash: [], strategies: [] }, settings({ environment: "real" }));
    expect(report?.figures[0].value).toBe(110);
  });
});

describe("minor units, validation and display", () => {
  test("P minor units: JPY has none, others two; rounding is half away from zero", () => {
    expect([minorUnits("JPY"), minorUnits("USD"), minorUnits("PHP")]).toEqual([0, 2, 2]);
    expect(convertAmount(100, parseRate("163.375")!, "JPY")).toBe(16338);
    expect(convertAmount(-100, parseRate("163.375")!, "JPY")).toBe(-16338);
    expect(convertAmount(1500, parseRate("0.0061")!, "USD")).toBe(9.15);
    expect(convertAmount(0.05, parseRate("0.1")!, "USD")).toBe(0.01);
    expect(fitsMinorUnits("1500", "JPY")).toBe(true);
    expect(fitsMinorUnits("1500.50", "JPY")).toBe(false);
    expect(fitsMinorUnits("1500.50", "EUR")).toBe(true);
    expect("error" in buildGeneralRecord({ type: "expense", category: "Trading software", customCategory: "", description: "", amount: "1500.5", currency: "JPY", status: "Paid", date: "2026-12-01", accountId: "", recurring: "", deductibility: "unreviewed", reference: "" }, [], "x", undefined, "2026-12-19")).toBe(true);
  });

  test("Q invalid rates and codes are refused", () => {
    for (const bad of ["0", "0.0000000000", "-1.1", "1e3", "NaN", "Infinity", "1,10", "", " ", "1.12345678901", "12345678901", "abc"]) {
      expect(parseRate(bad), bad).toBeNull();
    }
    expect(parseRate("0.0175")).toBe("0.0175000000");
    expect(formatRate("1.1000000000")).toBe("1.1");
    expect(formatRate("163.0000000000")).toBe("163");
    expect("error" in buildGeneralRecord({ type: "expense", category: "Trading software", customCategory: "", description: "", amount: "10", currency: "XYZ", status: "Paid", date: "2026-12-01", accountId: "", recurring: "", deductibility: "unreviewed", reference: "" }, [], "x", undefined, "2026-12-19")).toBe(true);
  });

  test("no USD symbol on another currency", () => {
    vi.stubGlobal("window", {});
    applyReportingCurrency("EUR");
    expect(formatUsd(110)).toBe("€110.00");
    expect(formatUsdShort(-1234)).toBe("−€1,234");
    expect(formatUsdAxis(500)).toBe("€500");
    applyReportingCurrency("AUD");
    expect(formatUsd(5)).toBe("A$5.00");
    applyReportingCurrency("JPY");
    expect(formatUsd(16338)).toBe("¥16,338");
    applyReportingCurrency("SGD");
    expect(formatUsdShort(1234)).toBe("+SGD\u00a01,234");
    expect(formatMoney(1500, "JPY")).toBe("¥1,500");
  });
});

describe("capital, returns and broker data", () => {
  test("returns stay native; mixed-currency accounts are never combined", () => {
    const accounts = [account("usd", "USD"), account("eur", "EUR")];
    const book = rateBook([rate("EUR", "USD", DAY, "1.10")]);
    const { converted } = toReportingTrades([trade("u", "usd", 100), trade("e", "eur", 100)], accounts, book, "USD");
    expect(accountReturns(accounts[1], { trades: converted, cash: [] })?.gain).toBeCloseTo(1, 10);
    expect(portfolioReturns(accounts, { trades: converted, cash: [] })).toBeNull();
    expect(tradeStats(converted).net).toBe(210);
  });

  test("S balance and equity stay N/A without a snapshot", () => {
    const a = account("live", "EUR", { type: "Personal Live", size: null, balance: null, equity: null });
    expect(balanceHistory(a, { trades: [], cash: [] })).toBeNull();
  });

  test("the detail CSV carries original amount, currency, rate, date, source and status", () => {
    const book = rateBook([rate("EUR", "USD", DAY, "1.10", { source: "Bank statement" })]);
    const cash = toReportingCash([expense("e1", 100, "EUR"), expense("e2", 50, "GBP")], book, "USD");
    const report = buildReport({ accounts: [], trades: [], cash, strategies: [] }, settings({ type: "general" }))!;
    const rows = detailCsv(report);
    expect(rows[0]).toEqual(expect.arrayContaining(["Amount", "Original amount", "Original currency", "Exchange rate", "Rate date", "Rate source", "Conversion"]));
    expect(rows.slice(1).map((r) => r.slice(-8))).toEqual([
      ["USD", -110, "-100.00", "EUR", "1.1", "2026-12-10", "Bank statement", "Converted"],
      ["USD", "N/A", "-50.00", "GBP", "", "2026-12-10", "", "Not converted: no rate for this date"],
    ]);
    expect(report.notes.join(" ")).toMatch(/Incomplete conversion/);
  });
});

describe("rate correction preview", () => {
  test("lists the trades and unlocked records a correction reconverts, never the locked ones", () => {
    const active = rate("EUR", "USD", DAY, "1.10");
    const book = rateBook([active]);
    const { converted } = toReportingTrades([trade("t1", "eur", 50), trade("t2", "eur", 20, "2026-12-11")], [account("eur", "EUR")], book, "USD");
    const cash = toReportingCash([expense("free", 100, "EUR"), expense("locked", 100, "EUR", DAY, { fxRateId: active.id }), expense("usd", 5, "USD")], book, "USD");
    expect(followingRate(converted, active.id).map((t) => t.id)).toEqual(["t1"]);
    expect(followingRate(cash, active.id).map((r) => r.id)).toEqual(["free"]);
    expect(followingRate(cash, "other")).toEqual([]);
  });
});
