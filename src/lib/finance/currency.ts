/**
 * P2G-R currency catalog and exact conversion arithmetic. Amounts reach the engine as cent-exact numbers (see financial-precision.md);
 * every conversion here runs on integers (BigInt), never on binary floating point, and rounds once, half away from zero, to the minor
 * units of the target currency.
 */

/** Supported ISO 4217 codes, in the order the selectors show them. The database checks hold the same list. */
export const SUPPORTED_CURRENCIES = ["USD", "PHP", "EUR", "GBP", "JPY", "AUD", "CAD", "SGD", "CHF", "NZD"] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

export const DEFAULT_REPORTING_CURRENCY: CurrencyCode = "USD";

export const isCurrency = (value: unknown): value is CurrencyCode => SUPPORTED_CURRENCIES.includes(value as CurrencyCode);

/** ISO 4217 minor units. Every supported currency has 2, except the yen, which has none. */
const MINOR_UNITS: Partial<Record<string, number>> = { JPY: 0 };
export const minorUnits = (currency: string) => MINOR_UNITS[currency] ?? 2;

/** Rates are stored as numeric(20,10): at most 10 whole digits and 10 decimals. */
const RATE_DECIMALS = 10;
const RATE_PATTERN = /^(\d{1,10})(?:\.(\d{1,10}))?$/;

/**
 * Exact rate text with 10 decimals, or null for anything that is not a positive decimal of the stored precision: zero, a negative
 * value, an exponent, "NaN", "Infinity", a comma or any other character is refused.
 */
export function parseRate(text: string): string | null {
  const match = RATE_PATTERN.exec(text.trim());
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, "");
  const exact = `${whole}.${(match[2] ?? "").padEnd(RATE_DECIMALS, "0")}`;
  return /[1-9]/.test(exact) ? exact : null;
}

/** Rate without trailing zeros, e.g. "1.1" or "0.0175". */
export const formatRate = (rate: string) => rate.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

const pow10 = (n: number) => 10n ** BigInt(n);
const rateUnits = (rate: string) => {
  const [whole, fraction = ""] = rate.split(".");
  return BigInt(whole + fraction.padEnd(RATE_DECIMALS, "0").slice(0, RATE_DECIMALS));
};

/** n ÷ d rounded half away from zero; d is above zero. */
function divRound(n: bigint, d: bigint): bigint {
  const q = n / d;
  const r = n % d;
  const abs = r < 0n ? -r : r;
  return 2n * abs >= d ? q + (n < 0n ? -1n : 1n) : q;
}

/** A cent-exact engine amount as integer cents. Stored amounts have at most two decimals, so this is exact. */
function centsOf(amount: number): bigint {
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents)) throw new Error("amount outside the safe range");
  return BigInt(cents);
}

/**
 * Converts one amount: amount × rate (or amount ÷ rate for the inverse of a verified rate of the same day), rounded once to the minor
 * units of `to`. The sign is kept. The result is a number with at most `minorUnits(to)` decimals.
 */
export function convertAmount(amount: number, rate: string, to: string, inverse = false): number {
  const cents = centsOf(amount);
  const units = rateUnits(rate);
  if (units <= 0n) throw new Error("rate must be above zero");
  const m = minorUnits(to);
  const minor = inverse
    ? divRound(cents * pow10(RATE_DECIMALS) * pow10(m), units * 100n)
    : divRound(cents * units * pow10(m), pow10(2 + RATE_DECIMALS));
  return Number(minor) / 10 ** m;
}

/** Whether an amount text has no more decimals than the currency allows (the yen has none). */
export function fitsMinorUnits(text: string, currency: string): boolean {
  const decimals = /\.(\d+)$/.exec(text.trim())?.[1] ?? "";
  return decimals.replace(/0+$/, "").length <= minorUnits(currency);
}
