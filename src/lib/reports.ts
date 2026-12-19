import { isValidIsoDate } from "@/lib/dates";
import type { Account, AccountScope, Certificate, Strategy, StrategyAssignments, Trade } from "@/lib/domain/types";
import { isEvidenceData, type toCsv } from "@/lib/files";
import { byMonth } from "@/lib/finance/analytics";
import { relevantAccounts, taggedTrades } from "@/lib/finance/attribution";
import { accountsInScope, forAccounts } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";

export interface ReportSettings {
  scope: AccountScope;
  from: string;
  to: string;
  strategyId: string;
  maskLogins: boolean;
  includeTrades: boolean;
  includeCertificates: boolean;
}

interface ReportInput {
  accounts: Account[];
  trades: Trade[];
  strategies: Strategy[];
  assignments: StrategyAssignments;
  certificates: Certificate[];
}

/** Shows at most the last four digits, and none of a login too short to hide the rest. */
export const maskLogin = (login: string) => `••••${login.length > 4 ? login.slice(-4) : ""}`;

/** Every figure in the portfolio report, or null when the date range is invalid. */
export function reportData(data: ReportInput, settings: ReportSettings) {
  const { scope, from, to, strategyId } = settings;
  if (!isValidIsoDate(from) || !isValidIsoDate(to) || from > to) return null;
  const everyStrategy = strategyId === "all";
  const accounts = accountsInScope(everyStrategy ? data.accounts : relevantAccounts(strategyId, data), scope);
  const trades = forAccounts(everyStrategy ? data.trades : taggedTrades(data.trades, strategyId), accounts)
    .filter((t) => t.date >= from && t.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date));
  const ids = new Set(accounts.map((a) => a.id));
  return {
    strategyName: everyStrategy ? null : (data.strategies.find((s) => s.id === strategyId)?.name ?? "Unknown"),
    trades,
    stats: tradeStats(trades),
    accounts: accounts.map((account) => ({
      account,
      login: settings.maskLogins ? maskLogin(account.login) : account.login,
      stats: tradeStats(forAccounts(trades, [account])),
    })),
    months: byMonth(trades).reverse(),
    importedCount: trades.filter((t) => t.ticket).length,
    certificates: settings.includeCertificates ? data.certificates.filter((c) => ids.has(c.account) && isEvidenceData(c.data)) : [],
  };
}

export type ReportData = NonNullable<ReturnType<typeof reportData>>;

/** Account performance rows; a strategy report also names its strategy. */
export function reportCsv(report: ReportData, { from, to }: ReportSettings): Parameters<typeof toCsv>[0] {
  const status = report.importedCount ? "SYNTHETIC_AND_IMPORTED_NOT_VERIFIED" : "SYNTHETIC_NOT_VERIFIED";
  const strategy = report.strategyName === null ? [] : [report.strategyName];
  return [
    [
      "data_status",
      ...strategy.map(() => "strategy"),
      ...["period_from", "period_to", "account", "account_login", "type", "status", "currency", "closed_trades", "wins", "losses"],
      ...["break_even", "win_rate_pct", "profit_factor", "realized_net_pnl"],
    ],
    ...report.accounts.map(({ account, login, stats }) => [
      status,
      ...strategy,
      ...[from, to, account.label, login, account.type, account.status, "USD", stats.count, stats.wins, stats.losses, stats.breakEven],
      stats.winRate?.toFixed(2) ?? "N/A",
      stats.profitFactor?.toFixed(2) ?? "N/A",
      stats.count ? stats.net.toFixed(2) : "N/A",
    ]),
  ];
}
