import "server-only";
import { isValidIsoDate } from "@/lib/dates";
import { isCurrency, parseRate } from "@/lib/finance/currency";

/**
 * P2I-R2: the exchange rate provider, called from the server only.
 *
 * Frankfurter (https://frankfurter.dev): open-source API over the European Central Bank's euro foreign exchange reference rates. Free,
 * no account, no API key and no published request quota; ECB data may be reused with the source named. It publishes one rate per TARGET
 * business day around 16:00 CET, from 1999, for every currency TradeAxis supports (USD, PHP, EUR, GBP, JPY, AUD, CAD, SGD, CHF, NZD).
 * A pair without EUR is the provider's own cross of two ECB rates.
 *
 * Requests carry only currency codes and dates: never an amount, account, trade, user or workspace. No credential exists to expose.
 * Failures are remembered for a few minutes so that a slow or broken provider never delays every page.
 */

export const FX_PROVIDER = {
  name: "Frankfurter",
  source: "Frankfurter · ECB reference rate",
  url: "https://api.frankfurter.dev/v1",
  terms: "https://frankfurter.dev",
} as const;

const TIMEOUT_MS = 5000;
const COOL_DOWN_MS = 10 * 60 * 1000;
let failedAt = 0;

export type Fetcher = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Off in tests and whenever the owner sets TRADEAXIS_FX_PROVIDER=off; then only saved rates are used. */
export const providerEnabled = () => process.env.TRADEAXIS_FX_PROVIDER !== "off" && process.env.NODE_ENV !== "test";

/** Published rates by provider day: "2026-12-23" → { EUR: "0.9532" }. */
export type Series = Map<string, Map<string, string>>;

export class ProviderError extends Error {}

/**
 * Daily rates of `base` in `quotes` (1 base = rate quote) published from `from` to `to`. Days without publication (weekends, TARGET
 * holidays, today before publication) are simply absent. Every value is checked: a supported currency, a valid day inside the range and
 * an exact positive decimal; anything else rejects the whole answer.
 */
export async function fetchSeries(base: string, quotes: readonly string[], from: string, to: string, fetcher: Fetcher = fetch as unknown as Fetcher): Promise<Series> {
  if (!isCurrency(base) || !quotes.length || !quotes.every((q) => isCurrency(q) && q !== base)) throw new ProviderError("unsupported currency");
  if (!isValidIsoDate(from) || !isValidIsoDate(to) || from > to) throw new ProviderError("invalid range");
  if (Date.now() - failedAt < COOL_DOWN_MS) throw new ProviderError("provider cooling down after a failure");
  const url = `${FX_PROVIDER.url}/${from}..${to}?base=${base}&symbols=${quotes.join(",")}`;
  try {
    const answer = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
    if (!answer.ok) throw new ProviderError(`provider answered ${answer.status}`);
    return readSeries(await answer.json(), base, quotes, to);
  } catch (error) {
    failedAt = Date.now();
    throw error instanceof ProviderError ? error : new ProviderError("provider unreachable");
  }
}

/** Exported for tests: the provider's JSON, validated. */
export function readSeries(body: unknown, base: string, quotes: readonly string[], to: string): Series {
  const data = body as { base?: unknown; rates?: unknown };
  if (!data || data.base !== base || !data.rates || typeof data.rates !== "object") throw new ProviderError("unexpected answer");
  const series: Series = new Map();
  for (const [day, values] of Object.entries(data.rates as Record<string, unknown>)) {
    // The provider may start the series on the last publication before `from`; that day is a valid "previous available" rate.
    if (!isValidIsoDate(day) || day > to || !values || typeof values !== "object") throw new ProviderError("unexpected day");
    const rates = new Map<string, string>();
    for (const [quote, value] of Object.entries(values as Record<string, unknown>)) {
      if (!quotes.includes(quote)) continue;
      // A JSON number prints back as the shortest text that reads as the same number: the provider's own decimals (at most 6).
      const exact = typeof value === "number" && Number.isFinite(value) ? parseRate(String(value)) : null;
      if (!exact) throw new ProviderError("unexpected rate");
      rates.set(quote, exact);
    }
    series.set(day, rates);
  }
  return series;
}

/** Test hook: forget a remembered failure. */
export const resetProviderState = () => {
  failedAt = 0;
};
