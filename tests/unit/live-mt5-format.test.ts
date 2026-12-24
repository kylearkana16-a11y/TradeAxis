import { describe, expect, test } from "vitest";
import { fixed, priceDigits, sumDecimals, syncSecond, volume } from "@/lib/connector/live-format";

/* P2J-R Live MT5 data display helpers. Synthetic values only. */

describe("P2J-R live MT5 data formatting", () => {
  test("each symbol keeps its broker precision on every row, including prices ending in zero", () => {
    const digits = priceDigits([
      { symbol: "AUDCHF.pro", prices: ["0.56281000", "0.56288000", null, null] },
      { symbol: "AUDCHF.pro", prices: ["0.56280000", "0.56288000", null, null] },
      { symbol: "XAUUSD", prices: ["2650.50000000", "2649.10000000", "2640.00000000", null] },
      { symbol: "USDJPY", prices: ["156.42000000", "156.42000000", null, null] },
    ]);
    expect(digits.get("AUDCHF.pro")).toBe(5);
    expect(digits.get("XAUUSD")).toBe(2);
    expect(digits.get("USDJPY")).toBe(2);
    expect(fixed("0.56280000", 5)).toBe("0.56280");
    expect(fixed("2650.5", 2)).toBe("2,650.50");
    expect(fixed("-1.2", 2)).toBe("-1.20");
  });

  test("volumes keep two decimals at least and drop only trailing zeros", () => {
    expect(volume("3.00000000")).toBe("3.00");
    expect(volume("0.12500000")).toBe("0.125");
    expect(volume("1250.00000000")).toBe("1,250.00");
  });

  test("totals are exact sums of the reported values (no floating-point artefacts)", () => {
    expect(sumDecimals(["-24.36", "-27.84", "-34.80", "-34.80", "-24.36"], 2)).toBe("-146.16");
    expect(sumDecimals(["0.10", "0.20"], 2)).toBe("0.30");
    expect(sumDecimals(["15.00", "-15.00"], 2)).toBe("0.00");
    expect(sumDecimals(["-0.05"], 2)).toBe("-0.05");
    expect(sumDecimals(["0.50000000", "0.10000000", "1.25000000", "2.00000000"], 8)).toBe("3.85000000");
    expect(sumDecimals([], 2)).toBe("0.00");
  });

  test("synchronization times are shown to the second in the reporting zone", () => {
    expect(syncSecond("2026-12-24T15:33:09.466Z")).toBe("Dec 24, 23:33:09 (Manila)");
    expect(syncSecond(null)).toBe("never");
    expect(syncSecond("not a time")).toBe("not a time");
  });
});
