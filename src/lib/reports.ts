import { isValidIsoDate } from "@/lib/dates";
import { isProp, type Account, type AccountScope, type Certificate, type EnvironmentScope, type Strategy, type StrategyAssignments, type Trade } from "@/lib/domain/types";
import { isEvidenceData, type toCsv } from "@/lib/files";
import { byMonth } from "@/lib/finance/analytics";
import { relevantAccounts, taggedTrades } from "@/lib/finance/attribution";
import { accountsInScope, forAccounts } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import type { ReportType } from "@/lib/report-builder";
import { PERSONAL } from "@/lib/mode";
import { reportingCurrency } from "@/lib/finance/reporting";

export interface ReportSettings {
  type: ReportType;
  scope: AccountScope;
  from: string;
  to: string;
  strategyId: string;
  /** Prop firm name, or "all". */
  firm: string;
  accountType: string;
  category: string;
  /** Cash group, or "all". */
  group: string;
  status: string;
  deductibility: string;
  currency: string;
  maskLogins: boolean;
  includeTrades: boolean;
  includeCertificates: boolean;
  /** Trading reports only (P2G): real by default, demo, or both with a mixed-results notice. Financial reports are always real. */
  environment?: EnvironmentScope;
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

/** Accounts in scope that also match the firm and account type filters. Without an environment, a group scope holds real accounts only. */
export const filterReportAccounts = (
  accounts: readonly Account[],
  { scope, firm, accountType }: Pick<ReportSettings, "scope" | "firm" | "accountType">,
  environment: EnvironmentScope = "real",
) =>
  accountsInScope(accounts, scope, environment).filter(
    (a) => (firm === "all" || (isProp(a) && a.name === firm)) && (accountType === "all" || a.type === accountType),
  );

/** Every figure in the portfolio report, or null when the date range is invalid. */
export function reportData(data: ReportInput, settings: ReportSettings) {
  const { from, to, strategyId } = settings;
  if (!isValidIsoDate(from) || !isValidIsoDate(to) || from > to) return null;
  const everyStrategy = strategyId === "all";
  const accounts = filterReportAccounts(everyStrategy ? data.accounts : relevantAccounts(strategyId, data), settings, settings.environment);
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
    certificates: settings.includeCertificates ? data.certificates.filter((c) => ids.has(c.account) && (Boolean(c.fileId) || isEvidenceData(c.data))) : [],
  };
}

export type ReportData = NonNullable<ReturnType<typeof reportData>>;

/** Account performance rows; a strategy report also names its strategy. */
export function reportCsv(report: ReportData, { from, to }: ReportSettings): Parameters<typeof toCsv>[0] {
  const status = PERSONAL ? "SAVED_RECORDS_NOT_BROKER_VERIFIED" : report.importedCount ? "SYNTHETIC_AND_IMPORTED_NOT_VERIFIED" : "SYNTHETIC_NOT_VERIFIED";
  const strategy = report.strategyName === null ? [] : [report.strategyName];
  return [
    [
      "data_status",
      ...strategy.map(() => "strategy"),
      ...["period_from", "period_to", "account", "account_login", "type", "status", "currency", "closed_trades", "wins", "losses"],
      ...["break_even", "win_rate_pct", "profit_factor", "realized_net_pnl", "profit_retention_pct"],
    ],
    ...report.accounts.map(({ account, login, stats }) => [
      status,
      ...strategy,
      ...[from, to, account.label, login, account.type, account.status, reportingCurrency(), stats.count, stats.wins, stats.losses, stats.breakEven],
      stats.winRate?.toFixed(2) ?? "N/A",
      stats.profitFactor?.toFixed(2) ?? "N/A",
      stats.count ? stats.net.toFixed(2) : "N/A",
      stats.profitRetention?.toFixed(2) ?? "N/A",
    ]),
  ];
}
