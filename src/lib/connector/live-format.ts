/**
 * P2J-R: display helpers for Live MT5 data. Values arrive as exact decimal text from the server; sums are done in integer units so a total
 * never shows a floating-point rounding artefact. Nothing here changes a financial formula: totals add what the broker reported.
 */

const DECIMALS = /^-?\d+(?:\.(\d+))?$/;

/** Decimals a value really carries, trailing zeros removed ("0.56281000" → 5, "2650.50" → 1). */
function significant(value: string): number {
  const m = DECIMALS.exec(value);
  return m?.[1] ? m[1].replace(/0+$/, "").length : 0;
}

/**
 * The price precision of each symbol. P2J-R1: the broker's own MT5 SYMBOL_DIGITS, as the connector reported it (`broker`), always wins:
 * USDJPY at 3 digits shows 156.420, never 156.42. Only a symbol the broker's precision is unknown for (older connector, imported data)
 * falls back to the most decimals any of its reported prices carries, at least 2, at most 8; that fallback cannot see trailing zeros.
 */
export function priceDigits(rows: readonly { symbol: string; prices: readonly (string | null)[] }[], broker: Readonly<Record<string, number>> = {}): Map<string, number> {
  const digits = new Map<string, number>();
  for (const { symbol, prices } of rows) {
    if (Object.hasOwn(broker, symbol)) {
      digits.set(symbol, broker[symbol]);
      continue;
    }
    const most = Math.max(2, ...prices.filter((p): p is string => p !== null).map(significant));
    digits.set(symbol, Math.min(8, Math.max(digits.get(symbol) ?? 2, most)));
  }
  return digits;
}

/** A price at a fixed number of decimals, from its exact text (no float rounding). */
export function fixed(value: string, digits: number): string {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const kept = fraction.slice(0, digits).padEnd(digits, "0");
  return `${negative ? "-" : ""}${Number(whole).toLocaleString("en-US")}${digits ? `.${kept}` : ""}`;
}

/** Lots with at least two decimals and no trailing zeros beyond them ("3.00000000" → "3.00", "0.125" → "0.125"). */
export const volume = (value: string) => fixed(value, Math.max(2, significant(value)));

/** Exact sum of decimal strings, returned as text with `scale` decimals. */
export function sumDecimals(values: readonly string[], scale: number): string {
  let total = 0n;
  for (const v of values) {
    const negative = v.startsWith("-");
    const [whole, fraction = ""] = (negative ? v.slice(1) : v).split(".");
    const units = BigInt(whole || "0") * 10n ** BigInt(scale) + BigInt(fraction.slice(0, scale).padEnd(scale, "0") || "0");
    total += negative ? -units : units;
  }
  const negative = total < 0n;
  const abs = negative ? -total : total;
  const base = 10n ** BigInt(scale);
  const fraction = (abs % base).toString().padStart(scale, "0");
  return `${negative ? "-" : ""}${abs / base}${scale ? `.${fraction}` : ""}`;
}

const SECOND = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
/** A synchronization time to the second, in the reporting zone (Asia/Manila), as the other sync times. Seconds matter: prices move. */
export function syncSecond(iso: string | null): string {
  if (!iso) return "never";
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : `${SECOND.format(at)} (Manila)`;
}
