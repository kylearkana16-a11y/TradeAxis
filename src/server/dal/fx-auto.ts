import "server-only";
import type { ExchangeRate, FxStatus } from "@/lib/domain/types";
import { addDays } from "@/lib/dates";
import type { VerifiedClaims } from "@/server/db";
import { FX_PROVIDER, type Fetcher, fetchSeries, ProviderError, providerEnabled, type Series } from "@/server/fx/provider";
import { audit, type Db, inWorkspace, isUniqueViolation } from "./core";
import { reportingCurrencyOf } from "./currency";

/**
 * P2I-R2: automatic exchange rates. Before the workspace is read, the server finds every (currency, day) its records convert on and
 * fetches the rates that are missing, in one request per currency, from the provider (src/server/fx/provider.ts). Saved rates are the
 * cache: a day that has a rate, fetched or entered by hand, is never asked for again and never changed.
 *
 * Day policy (documented in docs/backend/implementation-plan.md "P2I-R2"):
 * - A day with a publication uses that day's rate.
 * - A weekend, holiday or other day without publication uses the latest publication before it ("previous available rate"); the
 *   reference names the publication day. Such a rate is saved only for days before today.
 * - Today before publication: the latest publication is used for display only, marked provisional, never saved or locked.
 * - Provider unreachable: a saved provider rate of the same pair from the 7 days before is used for display only, marked stale.
 * - Otherwise nothing: the record stays unconverted and is disclosed. A rate is never invented and never 1:1.
 */

const STALE_DAYS = 7;
const LOOK_BACK_DAYS = 10;

interface Need {
  currency: string;
  day: string;
}

/** Every (currency, day) a ledger record or a closed trade converts on into the reporting currency, up to today. */
async function needsOf(db: Db, workspaceId: string, reporting: string, today: string): Promise<Need[]> {
  const rows = await db.$queryRaw<{ currency: string; day: Date }[]>`
    SELECT DISTINCT x.currency, x.day FROM (
      SELECT e.currency, e.entry_date AS day FROM app.ledger_entries e WHERE e.workspace_id = ${workspaceId}::uuid
      UNION
      SELECT a.currency, t.trading_day AS day FROM app.trades t
        JOIN app.accounts a ON a.workspace_id = t.workspace_id AND a.id = t.account_id
        WHERE t.workspace_id = ${workspaceId}::uuid AND t.voided_at IS NULL
    ) x
    WHERE x.currency <> ${reporting} AND x.day <= ${today}::date`;
  return rows.map((r) => ({ currency: r.currency, day: r.day.toISOString().slice(0, 10) }));
}

/** The latest publication on or before `day`. */
function publishedFor(series: Series, quote: string, day: string): { day: string; rate: string } | null {
  let best: { day: string; rate: string } | null = null;
  for (const [published, rates] of series) {
    const rate = rates.get(quote);
    if (rate && published <= day && (!best || published > best.day)) best = { day: published, rate };
  }
  return best;
}

const referenceOf = (published: string, day: string) => (published === day ? `ECB ${published}` : `ECB ${published} (previous available rate)`);

const transient = (kind: "provisional" | "stale", currency: string, reporting: string, day: string, rate: string, reference: string, at: string): ExchangeRate => ({
  id: `${kind}:${currency}>${reporting}>${day}`,
  base: currency,
  quote: reporting,
  date: day,
  rate,
  source: FX_PROVIDER.source,
  reference,
  createdAt: at,
  status: kind,
});

/**
 * Fills the missing rates of the signed-in workspace and returns the display-only rates (provisional and stale) and the status shown
 * beside the currency selector. The plan is read in one transaction, the provider is called outside any transaction, and only new
 * exchange rates and one audit line are written in a second one, under RLS. A concurrent refresh that saved a day first wins.
 */
const PAGE_CHECK_MS = 60_000;
/** One entry per user, the oldest dropped first. */
const MAX_PAGE_CHECKS = 1_000;
const pageChecks = new Map<string, { at: number; today: string; result: Awaited<ReturnType<typeof refreshRates>> }>();

/**
 * The page-load form of refreshRates. With the provider off (CI, or TRADEAXIS_FX_PROVIDER=off) it touches no table at all;
 * with it on, one check per user per minute, so moving between pages does not repeat the workspace scan. A record saved in
 * the meantime locks its own rate (saveDayRate), and saved rates are always read with the records.
 */
export async function refreshRatesForPage(viewer: VerifiedClaims, today: string) {
  if (!providerEnabled()) {
    const status: FxStatus = { provider: FX_PROVIDER.source, enabled: false, lastFetchedAt: null, fetched: 0, failed: false, missing: 0 };
    return { status, rates: [] as ExchangeRate[] };
  }
  const cached = pageChecks.get(viewer.sub);
  if (cached && cached.today === today && Date.now() - cached.at < PAGE_CHECK_MS) return cached.result;
  const result = await refreshRates(viewer, today);
  pageChecks.delete(viewer.sub);
  if (pageChecks.size >= MAX_PAGE_CHECKS) pageChecks.delete(pageChecks.keys().next().value!);
  pageChecks.set(viewer.sub, { at: Date.now(), today, result });
  return result;
}

/** Forgets the page-load check of one user, after a change that needs new rates (the reporting currency). */
export function forgetPageCheck(viewer: VerifiedClaims) {
  pageChecks.delete(viewer.sub);
}

export async function refreshRates(viewer: VerifiedClaims, today: string, fetcher?: Fetcher) {
  const plan = await inWorkspace(viewer, async (db, workspaceId) => {
    const reporting = await reportingCurrencyOf(db, workspaceId);
    const enabled = providerEnabled() || Boolean(fetcher);
    const active = await db.exchangeRate.findMany({
      where: { workspaceId, supersededAt: null },
      select: { baseCurrency: true, quoteCurrency: true, rateDate: true, rate: true, source: true, createdAt: true },
    });
    const has = new Set(active.flatMap((r) => [`${r.baseCurrency}>${r.quoteCurrency}>${r.rateDate.toISOString().slice(0, 10)}`, `${r.quoteCurrency}>${r.baseCurrency}>${r.rateDate.toISOString().slice(0, 10)}`]));
    const fromProvider = active.filter((r) => r.source === FX_PROVIDER.source);
    const lastFetchedAt = fromProvider.reduce<Date | null>((last, r) => (!last || r.createdAt > last ? r.createdAt : last), null);
    const missing = (await needsOf(db, workspaceId, reporting, today)).filter((n) => !has.has(`${n.currency}>${reporting}>${n.day}`));
    const status: FxStatus = { provider: FX_PROVIDER.source, enabled, lastFetchedAt: lastFetchedAt?.toISOString() ?? null, fetched: 0, failed: false, missing: missing.length };
    return { reporting, enabled, fromProvider, missing, status };
  });
  const { reporting, enabled, fromProvider, missing, status } = plan;
  const shown: ExchangeRate[] = [];
  if (!missing.length || !enabled) return { status, rates: shown };
  {
    const now = new Date().toISOString();
    const saved: { baseCurrency: string; quoteCurrency: string; rateDate: Date; rate: string; source: string; reference: string }[] = [];
    const unresolved: Need[] = [];
    for (const currency of [...new Set(missing.map((n) => n.currency))]) {
      const days = missing.filter((n) => n.currency === currency).map((n) => n.day).sort();
      let series: Series;
      try {
        series = await fetchSeries(currency, [reporting], addDays(days[0], -LOOK_BACK_DAYS), days.at(-1)!, fetcher);
      } catch {
        status.failed = true;
        unresolved.push(...days.map((day) => ({ currency, day })));
        continue;
      }
      for (const day of days) {
        const published = publishedFor(series, reporting, day);
        if (!published) unresolved.push({ currency, day });
        else if (day < today) {
          saved.push({ baseCurrency: currency, quoteCurrency: reporting, rateDate: new Date(`${day}T00:00:00Z`), rate: published.rate, source: FX_PROVIDER.source, reference: referenceOf(published.day, day) });
        } else shown.push(transient("provisional", currency, reporting, day, published.rate, `ECB ${published.day} (latest available, provisional)`, now));
      }
    }

    // Stale fallback: only when the provider failed, only a saved provider rate of the same pair, at most 7 days older.
    for (const need of unresolved) {
      const cached = status.failed
        ? fromProvider
            .filter((r) => r.baseCurrency === need.currency && r.quoteCurrency === reporting)
            .map((r) => ({ day: r.rateDate.toISOString().slice(0, 10), rate: r.rate.toFixed(10) }))
            .filter((r) => r.day < need.day && r.day >= addDays(need.day, -STALE_DAYS))
            .sort((a, b) => (a.day < b.day ? 1 : -1))[0]
        : undefined;
      if (cached) shown.push(transient("stale", need.currency, reporting, need.day, cached.rate, `Saved rate of ${cached.day}; provider unavailable`, now));
    }

    if (saved.length) {
      try {
        status.fetched = await inWorkspace(viewer, async (db, workspaceId) => {
          const rows = await db.exchangeRate.createManyAndReturn({ data: saved.map((r) => ({ ...r, workspaceId })), select: { id: true } });
          // Counts and pairs only: no amount in the audit history.
          await audit(db, viewer, workspaceId, "exchange_rate.fetched", "exchange_rate", rows[0].id, {
            provider: FX_PROVIDER.name, count: rows.length, pairs: [...new Set(saved.map((r) => `${r.baseCurrency}>${r.quoteCurrency}`))],
          });
          return rows.length;
        });
        status.lastFetchedAt = now;
      } catch (error) {
        // Another refresh saved one of these days first (the guard allows one active rate per pair and day): read again next time.
        if (!isUniqueViolation(error)) throw error;
        saved.length = 0;
      }
    }
    status.missing = missing.length - saved.length - shown.length;
    return { status, rates: shown };
  }
}

/** The provider's rate for one past day, read before the record is saved. `published` is null when the provider had none. */
export interface DayRate {
  from: string;
  to: string;
  day: string;
  published: { day: string; rate: string } | null;
}
/** Thrown inside a transaction that needs a provider rate it was not given: nothing was written yet, and the transaction ends. */
class DayRateNeeded extends Error {
  constructor(readonly need: Omit<DayRate, "published">) {
    super("exchange rate needed");
  }
}

/**
 * Saves a financial record that may lock a provider rate (P2K.2). Whether one is needed is known only from the workspace's records, but the
 * provider is another company's server: a transaction never waits for it. So `save` runs without a rate; when it needs one it ends, the rate
 * is fetched with no transaction open, and `save` runs again with it. A reporting currency changed meanwhile asks once more.
 */
export async function withDayRate<T>(save: (rate?: DayRate) => Promise<T>, fetcher?: Fetcher): Promise<T> {
  let rate: DayRate | undefined;
  for (let turn = 0; ; turn++) {
    try {
      return await save(rate);
    } catch (error) {
      if (!(error instanceof DayRateNeeded) || turn >= 3) throw error;
      const { from, to, day } = error.need;
      rate = { ...error.need, published: null };
      try {
        rate.published = publishedFor(await fetchSeries(from, [to], addDays(day, -LOOK_BACK_DAYS), day, fetcher), to, day);
      } catch (failure) {
        if (!(failure instanceof ProviderError)) throw failure;
      }
    }
  }
}

/**
 * The provider rate of one past day for a financial record being saved, saved to the catalog so the record locks it. Null when the
 * provider is off, fails or has nothing on or before that day: the record is then saved unconverted, as before. Runs inside `withDayRate`.
 */
export async function saveDayRate(db: Db, viewer: VerifiedClaims, workspaceId: string, from: string, to: string, day: string, today: string, rate?: DayRate, enabled = providerEnabled()): Promise<string | null> {
  if (!enabled || day >= today) return null;
  if (!rate || rate.from !== from || rate.to !== to || rate.day !== day) throw new DayRateNeeded({ from, to, day });
  const { published } = rate;
  if (!published) return null;
  const row = await db.exchangeRate.create({
    data: { workspaceId, baseCurrency: from, quoteCurrency: to, rateDate: new Date(`${day}T00:00:00Z`), rate: published.rate, source: FX_PROVIDER.source, reference: referenceOf(published.day, day) },
    select: { id: true },
  });
  await audit(db, viewer, workspaceId, "exchange_rate.fetched", "exchange_rate", row.id, { provider: FX_PROVIDER.name, count: 1, pairs: [`${from}>${to}`] });
  return row.id;
}
