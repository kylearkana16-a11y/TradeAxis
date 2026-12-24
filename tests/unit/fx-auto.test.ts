import { describe, expect, test, vi } from "vitest";
import type { ExchangeRate } from "@/lib/domain/types";
import { convert, convertCurrent, rateBook } from "@/lib/finance/fx";

vi.mock("server-only", () => ({}));
const { readSeries } = await import("@/server/fx/provider");
const { fxSummary } = await import("@/components/layout/currency-select");

const rate = (over: Partial<ExchangeRate>): ExchangeRate => ({ id: "r", base: "EUR", quote: "USD", date: "2026-12-18", rate: "1.0500000000", source: "s", createdAt: "", ...over });

describe("P2I-R2 provider answers", () => {
  test("keeps the provider's exact decimals and only the requested currencies", () => {
    const series = readSeries({ base: "EUR", rates: { "2026-12-18": { USD: 1.0512, GBP: 0.83 } } }, "EUR", ["USD"], "2026-12-19");
    expect([...series.get("2026-12-18")!]).toEqual([["USD", "1.0512000000"]]);
  });

  test.each([
    ["another base", { base: "USD", rates: {} }],
    ["a negative rate", { base: "EUR", rates: { "2026-12-18": { USD: -1 } } }],
    ["a zero rate", { base: "EUR", rates: { "2026-12-18": { USD: 0 } } }],
    ["a text rate", { base: "EUR", rates: { "2026-12-18": { USD: "1.05" } } }],
    ["an exponent", { base: "EUR", rates: { "2026-12-18": { USD: 1e-9 } } }],
    ["a day after the range", { base: "EUR", rates: { "2026-12-20": { USD: 1.05 } } }],
    ["no rates", { base: "EUR" }],
  ])("refuses %s", (_, body) => {
    expect(() => readSeries(body, "EUR", ["USD"], "2026-12-19")).toThrow();
  });
});

describe("P2I-R2 conversions with automatic rates", () => {
  test("a display-only rate converts and says so; a saved rate of the same day wins", () => {
    const provisional = rate({ id: "provisional:EUR>USD>2026-12-18", status: "provisional", rate: "1.1000000000" });
    expect(convert(rateBook([provisional]), 100, "EUR", "USD", "2026-12-18")).toMatchObject({ status: "converted", amount: 110, rateStatus: "provisional" });
    const both = rateBook([provisional, rate({})]);
    expect(convert(both, 100, "EUR", "USD", "2026-12-18")).toMatchObject({ amount: 105 });
    expect(convert(both, 100, "EUR", "USD", "2026-12-18").rateStatus).toBeUndefined();
  });

  test("current values use the newest rate on or before today, in either direction; none means missing, never 1:1", () => {
    const book = rateBook([rate({ id: "a", date: "2026-12-10", rate: "1.0000000000" }), rate({ id: "b", base: "USD", quote: "EUR", date: "2026-12-18", rate: "0.8000000000" }), rate({ id: "c", date: "2026-12-30", rate: "9.0000000000" })]);
    expect(convertCurrent(book, 100, "EUR", "USD", "2026-12-24")).toMatchObject({ status: "converted", amount: 125, rateId: "b", inverse: true });
    expect(convertCurrent(book, 100, "GBP", "USD", "2026-12-24")).toMatchObject({ status: "missing", amount: null });
    expect(convertCurrent(book, 100, "USD", "USD", "2026-12-24")).toMatchObject({ status: "same", amount: 100 });
  });
});

describe("P2I-R2 rate status text", () => {
  test("names the source, the last update and a failure", () => {
    expect(fxSummary(null)).toBe("Exchange rates: saved rates only.");
    const fx = { provider: "Frankfurter · ECB reference rate", enabled: true, lastFetchedAt: "2026-12-24T07:41:09.000Z", fetched: 0, failed: false, missing: 0 };
    expect(fxSummary(fx)).toBe("Exchange rates: Frankfurter · ECB reference rate · updated 2026-12-24 07:41 UTC");
    expect(fxSummary({ ...fx, failed: true })).toMatch(/provider unavailable/);
    expect(fxSummary({ ...fx, enabled: false })).toMatch(/automatic rates off/);
  });
});
