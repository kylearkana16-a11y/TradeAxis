import { groupByDirection, groupByDuration, groupByInstrument, groupByMonth, groupBySession, groupByStrategy, groupByWeekday } from "@/lib/analytics/groups";
import { isDemo } from "@/lib/accounts/environment";
import { analyze } from "@/lib/analytics/query";
import { dayStreaks, tradeStreaks } from "@/lib/analytics/streaks";
import { DEMO_TODAY, isValidIsoDate } from "@/lib/dates";
import { isLive, isProp, type Account, type CashGroup, type CashRecord, type Conversion, type Deductibility, type Strategy, type Trade } from "@/lib/domain/types";
import type { toCsv } from "@/lib/files";
import type { GroupStats } from "@/lib/finance/analytics";
import { currencyOf, isGeneral, reportingCurrency, signedAmount } from "@/lib/finance/cash";
import { formatRate } from "@/lib/finance/currency";
import { conversionGaps, nativeRecord } from "@/lib/finance/fx";
import { formatMoney } from "@/lib/format";
import { DEDUCTIBILITY, deductibilityOf, isExpense, RECURRENCE, reviewLabel } from "@/lib/finance/general";
import { roundCents, sumBy } from "@/lib/finance/money";
import { inRange, portfolioReturns } from "@/lib/analytics/returns";
import { cashInScope, forAccounts } from "@/lib/finance/scope";
import { deductibilityTotals, financialSummary } from "@/lib/finance/summary";
import { tradeStats } from "@/lib/finance/trading";
import { filterReportAccounts, maskLogin, type ReportSettings } from "@/lib/reports";

export const REPORT_TYPES = {
  portfolio: "Portfolio Performance",
  account: "Account Performance",
  strategy: "Strategy Performance",
  analytics: "Advanced Analytics",
  financial: "Financial Summary",
  expense: "Expense Report",
  propFinance: "Prop Firm Financial",
  liveFinance: "Live Trading Financial",
  general: "General Expenses",
  deductible: "Deductible Expense Review",
} as const;
export type ReportType = keyof typeof REPORT_TYPES;

export type ReportFilter = "strategyId" | "firm" | "accountType" | "category" | "group" | "status" | "deductibility" | "currency";

const TRADING: ReportFilter[] = ["firm", "accountType", "strategyId"];
const LEDGER: ReportFilter[] = ["firm", "accountType", "group", "status", "currency"];
const EXPENSES: ReportFilter[] = ["firm", "accountType", "category", "deductibility", "currency"];
/** Filters each report offers. A filter that is not offered is never applied. */
export const REPORT_FILTERS: Record<ReportType, readonly ReportFilter[]> = {
  portfolio: TRADING,
  account: TRADING,
  strategy: TRADING,
  analytics: TRADING,
  financial: LEDGER,
  expense: EXPENSES,
  propFinance: LEDGER,
  liveFinance: ["group", "status", "currency"],
  general: ["category", "deductibility", "status", "currency"],
  deductible: EXPENSES,
};
const FILTER_DEFAULTS: Record<ReportFilter, string> = {
  strategyId: "all", firm: "all", accountType: "all", category: "all", group: "all", status: "all", deductibility: "all", currency: "USD",
};

/** Settings with every filter that this report does not offer set back to its default. */
export const activeSettings = (settings: ReportSettings): ReportSettings => ({
  ...settings,
  ...Object.fromEntries(Object.entries(FILTER_DEFAULTS).filter(([key]) => !REPORT_FILTERS[settings.type].includes(key as ReportFilter))),
});

const IN_REPORT: Partial<Record<ReportType, (record: CashRecord) => boolean>> = {
  expense: isExpense,
  deductible: isExpense,
  general: isGeneral,
  propFinance: (r) => ["expense", "payout", "refund", "pending"].includes(r.group),
  liveFinance: (r) => ["transfer", "liveExpense"].includes(r.group),
};
/** Whether a cash record belongs in a financial report of this type. */
export const inReport = (type: ReportType, record: CashRecord) => IN_REPORT[type]?.(record) ?? true;

export const GROUP_NAMES: Record<CashGroup, string> = {
  expense: "Prop firm expense",
  payout: "Payout received",
  refund: "Prop firm refund",
  pending: "Pending payout",
  transfer: "Broker transfer",
  liveExpense: "Live account expense",
  overhead: "General expense",
  overheadRefund: "General refund",
  payable: "Unpaid general expense",
};

type Format = "text" | "money" | "signed" | "percent" | "gain" | "ratio" | "r" | "count";
type Cell = string | number | null;

/** Raw values with a format, so the page, the PDF and the CSV always come from the same numbers. */
export interface ReportTable {
  title: string;
  columns: readonly (readonly [header: string, format: Format])[];
  rows: Cell[][];
  /** Sums of the rows above, in the same columns. */
  total?: Cell[];
  empty?: string;
}

export interface ReportFigure {
  label: string;
  value: number | null;
  format: Format;
  context: string;
}

export interface BuiltReport {
  title: string;
  currency: string;
  figures: ReportFigure[];
  tables: ReportTable[];
  notes: string[];
  /** Records behind the figures, for the detail table and the detail CSV. */
  detail: ReportTable;
}

export interface ReportSource {
  accounts: readonly Account[];
  /** In the reporting currency (P2G-R). */
  trades: readonly Trade[];
  /** In the reporting currency; a record without a rate keeps its own currency with `fx.status` "missing". */
  cash: readonly CashRecord[];
  strategies: readonly Strategy[];
  /** Trades whose day has no rate: disclosed, never counted. */
  unconvertedTrades?: readonly Trade[];
}

/** P2G-R traceability columns of every detail row: original amount and currency, rate, its date and source, converted status. */
const TRACE: ReportTable["columns"] = [
  ["Original amount", "text"], ["Original currency", "text"], ["Exchange rate", "text"], ["Rate date", "text"], ["Rate source", "text"], ["Conversion", "text"],
];
const plain = (value: number) => value.toFixed(2);
/** A record still in another currency than the report's has no converted amount: N/A, with its original kept beside it. */
function ledgerAmounts(r: CashRecord): Cell[] {
  const currency = reportingCurrency();
  const original = nativeRecord(r);
  if (currencyOf(r) !== currency) {
    return [currency, null, ...traceOf(signedAmount(original), currencyOf(original), { status: "missing", from: currencyOf(r), to: currency, date: r.date, originalAmount: r.amount, amount: null })];
  }
  return [currency, signedAmount(r), ...traceOf(signedAmount(original), currencyOf(original), r.fx)];
}
/** "EUR −100.00, PHP 1,500.00": unconverted totals by currency. */
const gapText = (items: readonly [string, number][]) =>
  conversionGaps(items, ([c]) => c, ([, v]) => v).map((g) => formatMoney(g.total, g.currency, true)).join(", ");
function traceOf(original: number, originalCurrency: string, fx: Conversion | undefined): Cell[] {
  if (!fx || fx.status === "same") return [plain(original), originalCurrency, "1", "", "", "Same currency"];
  if (fx.status === "missing") return [plain(original), originalCurrency, "", fx.date, "", "Not converted: no rate for this date"];
  const rate = fx.inverse ? `1/${formatRate(fx.rate!)}` : formatRate(fx.rate!);
  return [plain(original), originalCurrency, rate, fx.date, [fx.source, fx.reference].filter(Boolean).join(" · "), fx.locked ? "Converted (rate locked when saved)" : "Converted"];
}

const figure = (label: string, value: number | null, format: Format, context: string): ReportFigure => ({ label, value, format, context });

/** Every month from the first to the last record, so that a month without expenses shows as zero and not as a gap. */
export function monthsBetween(records: readonly { date: string }[]): string[] {
  const dates = records.map((r) => r.date).sort();
  if (!dates.length) return [];
  const months: string[] = [];
  const last = dates[dates.length - 1].slice(0, 7);
  for (let [y, m] = dates[0].split("-").map(Number); ; m === 12 ? (y++, (m = 1)) : m++) {
    const month = `${y}-${String(m).padStart(2, "0")}`;
    months.push(month);
    if (month >= last) return months;
  }
}

const total = (records: readonly CashRecord[]) => sumBy(records, (r) => r.amount);
const kindsOf = (records: readonly CashRecord[]) => [...new Set(records.map((r) => r.kind))].sort();

function categoryTable(expenses: readonly CashRecord[]): ReportTable {
  const all = total(expenses);
  const rows = kindsOf(expenses)
    .map((kind) => {
      const own = expenses.filter((r) => r.kind === kind);
      return [kind, own.length, total(own), all ? (total(own) / all) * 100 : null] as Cell[];
    })
    .sort((a, b) => (b[2] as number) - (a[2] as number));
  return {
    title: "Expenses by category",
    columns: [["Category", "text"], ["Payments", "count"], ["Paid", "money"], ["Share", "percent"]],
    rows,
    total: ["Total", expenses.length, all, all ? 100 : null],
    empty: "No paid expenses in this selection.",
  };
}

/** Paid expenses per calendar month, with the change from the month before. */
function monthlyExpenses(expenses: readonly CashRecord[], span: readonly CashRecord[] = expenses): ReportTable {
  let previous: number | null = null;
  const rows = monthsBetween(span).map((month) => {
    const own = expenses.filter((r) => r.date.startsWith(month));
    const of = (group: CashGroup) => total(own.filter((r) => r.group === group));
    const paid = total(own);
    const row: Cell[] = [month, of("expense"), of("liveExpense"), of("overhead"), paid, previous === null ? null : roundCents(paid - previous)];
    previous = paid;
    return row;
  });
  const sum = (i: number) => sumBy(rows, (r) => r[i] as number);
  return {
    title: "Monthly expenses",
    columns: [["Month", "text"], ["Prop firm", "money"], ["Live account", "money"], ["General", "money"], ["Total paid", "money"], ["Change from previous month", "signed"]],
    rows,
    total: ["Total", sum(1), sum(2), sum(3), sum(4), null],
    empty: "No paid expenses in this selection.",
  };
}

function yearlyExpenses(expenses: readonly CashRecord[]): ReportTable {
  const years = [...new Set(expenses.map((r) => r.date.slice(0, 4)))].sort();
  return {
    title: "Annual expenses",
    columns: [["Year", "text"], ["Payments", "count"], ["Total paid", "money"]],
    rows: years.map((y) => [y, expenses.filter((r) => r.date.startsWith(y)).length, total(expenses.filter((r) => r.date.startsWith(y)))]),
    empty: "No paid expenses in this selection.",
  };
}

function reviewTable(expenses: readonly CashRecord[], currency: string): ReportTable {
  const totals = deductibilityTotals(expenses, currency);
  return {
    title: "Deductibility review",
    columns: [["Your review", "text"], ["Payments", "count"], ["Paid", "money"]],
    rows: (Object.keys(DEDUCTIBILITY) as Deductibility[]).map((key) => [DEDUCTIBILITY[key], expenses.filter((r) => deductibilityOf(r) === key).length, totals[key]]),
    total: ["Total", expenses.length, total(expenses)],
  };
}

/** Confirmed amounts of the owner's review. Classification never changes actual expenses or cash. */
function confirmedTable(expenses: readonly CashRecord[], currency: string): ReportTable {
  const totals = deductibilityTotals(expenses, currency);
  const partial = expenses.filter((r) => deductibilityOf(r) === "partial");
  return {
    title: "Confirmed deductibility",
    columns: [["Amount", "text"], ["Payments", "count"], ["Total", "money"]],
    rows: [
      ["Actual expenses (full amounts)", expenses.length, totals.actual],
      ["Confirmed deductible", expenses.filter((r) => deductibilityOf(r) === "potential").length + partial.filter((r) => r.deductibleAmount !== undefined).length, totals.deductible],
      ["Confirmed non-deductible", expenses.filter((r) => deductibilityOf(r) === "non").length + partial.filter((r) => r.deductibleAmount !== undefined).length, totals.nonDeductible],
      ["Needs review", expenses.filter((r) => deductibilityOf(r) === "unreviewed").length, totals.unreviewed],
      ["Partially deductible, amount missing", partial.filter((r) => r.deductibleAmount === undefined).length, totals.partialMissing],
    ],
  };
}

const recurringTable = (expenses: readonly CashRecord[]): ReportTable => ({
  title: "Recurring expenses",
  columns: [["Category", "text"], ["Description", "text"], ["Repeats", "text"], ["Last payment", "text"], ["Paid", "money"]],
  rows: expenses.filter((r) => r.recurring).map((r) => [r.kind, r.description ?? "", RECURRENCE[r.recurring!].label, r.date, r.amount]),
  empty: "No paid expense is marked as recurring.",
});

function monthlyCash(records: readonly CashRecord[], currency: string): ReportTable {
  const rows = monthsBetween(records).map((month): Cell[] => {
    const s = financialSummary(records.filter((r) => r.date.startsWith(month)), currency);
    return [month, s.expenses, s.payouts, s.refunds, s.net, s.margin];
  });
  const sum = (i: number) => sumBy(rows, (r) => r[i] as number);
  return {
    title: "Monthly result",
    columns: [["Month", "text"], ["Paid expenses", "money"], ["Payouts", "money"], ["Refunds", "money"], ["Net result", "signed"], ["Financial profit margin", "percent"]],
    rows,
    // The margin of all months together, never a sum or an average of the monthly ones.
    total: ["Total", sum(1), sum(2), sum(3), sum(4), financialSummary(records, currency).margin],
    empty: "No financial records in this selection.",
  };
}

const ledger = (records: readonly CashRecord[], accounts: readonly Account[]): ReportTable => ({
  title: "Financial records",
  columns: [
    ["Date", "text"], ["Type", "text"], ["Category", "text"], ["Description", "text"], ["Account", "text"], ["Status", "text"], ["Review", "text"],
    ["Currency", "text"], ["Amount", "signed"], ...TRACE,
  ],
  rows: [...records]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((r) => [
      r.date, GROUP_NAMES[r.group], r.kind, r.description ?? "", accounts.find((a) => a.id === r.account)?.label ?? "Whole business", r.status,
      isExpense(r) ? reviewLabel(nativeRecord(r)) : "", ...ledgerAmounts(r),
    ]),
  empty: "No financial records in this selection.",
});

const GROUP_COLUMNS: ReportTable["columns"] = [
  ["Trades", "count"], ["Win rate", "percent"], ["Net P&L", "signed"], ["Realized R", "r"], ["Profit factor", "ratio"], ["Profit retention", "percent"],
  ["Expectancy", "signed"],
];
const groupTable = (title: string, group: string, groups: readonly GroupStats[]): ReportTable => ({
  title,
  columns: [[group, "text"], ...GROUP_COLUMNS],
  rows: groups.filter((g) => g.stats.count).map(({ name, stats: s }) => [name, s.count, s.winRate, s.net, s.r.total, s.profitFactor, s.profitRetention, s.expectancy]),
  empty: "No closed trades in this selection.",
});

function tradeDetail(trades: readonly Trade[], { accounts, strategies }: ReportSource): ReportTable {
  return {
    title: "Closed trade records",
    columns: [["Date", "text"], ["Trade ID", "text"], ["Account", "text"], ["Symbol", "text"], ["Side", "text"], ["Strategy", "text"], ["Costs", "money"], ["Net P&L", "signed"], ...TRACE],
    rows: trades.map((t) => {
      const own = t.native ?? t;
      const missing = t.fx?.status === "missing";
      return [
        t.date, t.id, accounts.find((a) => a.id === t.account)?.label ?? "", t.symbol, t.direction,
        strategies.find((s) => s.id === t.strategyId)?.name ?? "Unassigned", missing ? null : t.fees, missing ? null : t.net,
        ...traceOf(own.net, own.currency ?? t.fx?.from ?? reportingCurrency(), t.fx),
      ];
    }),
    empty: "No closed trades in this selection.",
  };
}

const SEPARATE = "Broker deposits and withdrawals, pending payouts and unpaid expenses are shown apart and never counted in the result.";
const MARGIN = "Financial profit margin is the net result divided by received payouts, the only recognized income. It is N/A without one and is not a trading return.";
const NOT_TAX = "Deductibility is your own review. It is not tax advice and not a tax statement.";

function tradingReport(source: ReportSource, settings: ReportSettings): Omit<BuiltReport, "title" | "currency"> {
  const { from, to, strategyId, type } = settings;
  const accounts = filterReportAccounts(source.accounts, settings, settings.environment);
  const trades = forAccounts(inRange(source.trades, { from, to }), accounts)
    .filter((t) => strategyId === "all" || t.strategyId === strategyId)
    .sort((a, b) => a.date.localeCompare(b.date));
  const stats = tradeStats(trades);
  const figures = [
    figure("Realized net P&L", stats.count ? stats.net : null, "signed", "After execution costs"),
    figure("Win rate", stats.winRate, "percent", `${stats.wins}W · ${stats.losses}L · ${stats.breakEven}BE`),
    figure("Profit factor", stats.profitFactor, "ratio", "Gross profit / loss"),
    figure("Closed trades", stats.count, "count", "Includes break-even"),
  ];
  const notes = [
    "Realized R counts only trades with an initial risk and is N/A without one.",
    "Profit retention is net P&L divided by the profit of the winning trades, after costs. It is N/A without a winning trade.",
  ];
  // Trades without a rate for their day are listed in the detail with their original values and no converted amount, never counted.
  const left = forAccounts(inRange(source.unconvertedTrades ?? [], { from, to }), accounts).filter((t) => strategyId === "all" || t.strategyId === strategyId);
  if (left.length) notes.push(`Incomplete conversion: ${left.length} ${left.length === 1 ? "trade has" : "trades have"} no exchange rate for ${left.length === 1 ? "its" : "their"} date and ${left.length === 1 ? "is" : "are"} not in these totals (${gapText(left.map((t) => [t.currency ?? "", t.net]))}).`);
  if (trades.some((t) => t.fx?.status === "converted")) notes.push(`Net P&L of accounts in another currency is converted to ${reportingCurrency()} with the rate of each trade's closing day; realized R uses the original amounts and never changes with the currency.`);
  const detail = tradeDetail([...trades, ...left].sort((a, b) => a.date.localeCompare(b.date)), source);
  const byStrategy = groupTable("Performance by strategy", "Strategy", groupByStrategy(trades, source.strategies));
  const byInstrument = groupTable("Performance by instrument", "Instrument", groupByInstrument(trades));
  const byMonth = groupTable("Monthly performance", "Month", groupByMonth(trades));
  if (type === "strategy") return { figures, tables: [byStrategy, byInstrument, byMonth], notes, detail };
  if (type === "analytics") {
    const streaks = { trades: tradeStreaks(trades), days: dayStreaks(trades) };
    const returns = strategyId === "all" ? portfolioReturns(accounts, source, { from, to }) : null;
    return {
      figures,
      tables: [
        byInstrument, byStrategy,
        groupTable("Long and short", "Side", groupByDirection(trades)),
        groupTable("Performance by weekday", "Day", groupByWeekday(trades)),
        groupTable("Performance by session", "Session", groupBySession(trades)),
        groupTable("Performance by duration", "Duration", groupByDuration(trades)),
        byMonth,
        {
          title: "Streaks",
          columns: [["Streak", "text"], ["Trades", "count"], ["Trading days", "count"]],
          rows: [
            ["Longest winning", streaks.trades.wins.longest?.length ?? 0, streaks.days.wins.longest?.length ?? 0],
            ["Longest losing", streaks.trades.losses.longest?.length ?? 0, streaks.days.losses.longest?.length ?? 0],
          ],
        },
        {
          title: "Risk",
          columns: [["Gain", "gain"], ["Max drawdown", "percent"], ["Daily variability", "percent"], ["Sharpe (daily)", "ratio"]],
          rows: [[returns?.gain ?? null, returns?.drawdown?.max ?? null, returns?.variability ?? null, returns?.sharpe ?? null]],
        },
      ],
      notes: [...notes, "Percentage gain and drawdown combine the accounts in scope as one portfolio, firm allocations included, and are not split by strategy. Variability and Sharpe need at least 20 trading days."],
      detail,
    };
  }
  return {
    figures,
    tables: [
      {
        title: "Performance by account",
        columns: [
          ["Account", "text"], ["Login", "text"], ["Type", "text"], ["Status", "text"], ["Trades", "count"], ["Win rate", "percent"], ["Net P&L", "signed"],
          ["Profit factor", "ratio"], ["Profit retention", "percent"], ["Gain", "gain"], ["Max drawdown", "percent"],
        ],
        rows: accounts.map((a) => {
          const { stats: own, returns } = analyze(source, { scope: a.id, from, to, strategyId });
          const login = settings.maskLogins ? maskLogin(a.login) : a.login;
          return [a.label, login, a.type, a.status, own.count, own.winRate, own.count ? own.net : null, own.profitFactor, own.profitRetention, returns?.gain ?? null, returns?.drawdown?.max ?? null];
        }),
        empty: "No accounts for this selection.",
      },
      byMonth,
    ],
    notes: [...notes, "Gain is adjusted for deposits and withdrawals and is calculated per account, never added up. Drawdown uses closed trades only."],
    detail,
  };
}

function financeReport(source: ReportSource, chosen: ReportSettings): Omit<BuiltReport, "title" | "currency"> {
  // Actual money only: a scope left on a demo account reads as All accounts.
  const settings = { ...chosen, scope: financeScopeOf(source.accounts, chosen.scope) };
  const { type, from, to, scope } = settings;
  // P2G-R: a financial report is always in the reporting currency. Records in other currencies are converted with the rate of their own
  // date; one without a rate keeps its original amount in the detail, is not in the totals, and the notes say so.
  const currency = reportingCurrency();
  const accounts = filterReportAccounts(source.accounts, settings);
  const narrowed = scope !== "all" || settings.firm !== "all" || settings.accountType !== "all";
  const ids = new Set(accounts.map((a) => a.id));
  const is = (filter: string, value: string) => filter === "all" || filter === value;
  const matching = inRange(cashInScope(source.cash, source.accounts, scope), { from, to }).filter(
    // A record without an account belongs to the whole business, so any account filter leaves it out.
    (r) =>
      (r.account ? !narrowed || ids.has(r.account) : !narrowed) &&
      is(settings.category, r.kind) && is(settings.group, r.group) && is(settings.status, r.status) &&
      (settings.deductibility === "all" || (isExpense(r) && deductibilityOf(r) === settings.deductibility)),
  );
  const relevant = matching.filter((r) => inReport(type, r));
  const records = relevant.filter((r) => currencyOf(r) === currency);
  const unconverted = relevant.filter((r) => currencyOf(r) !== currency);
  const left = unconverted.length;
  const converted = records.some((r) => r.fx?.status === "converted");
  const notes = [
    `Source: the TradeAxis ledger. Amounts are in ${currency}.${converted ? " Records in other currencies are converted with the rate of their own date (rate, date and source in the detail CSV)." : ""}`,
    ...(left ? [`Incomplete conversion: these totals are partial. ${left} ${left === 1 ? "record has" : "records have"} no exchange rate for ${left === 1 ? "its" : "their"} date and ${left === 1 ? "is" : "are"} left out (${gapText(unconverted.map((r) => [currencyOf(r), signedAmount(r)]))}).`] : []),
  ];
  const summary = financialSummary(records, currency);
  const { prop, live } = summary;
  const expenses = records.filter(isExpense);
  const detail = ledger([...records, ...unconverted], source.accounts);
  const months = monthsBetween(expenses).length;
  const recurring = expenses.filter((r) => r.recurring);

  switch (type) {
    case "expense":
      return {
        figures: [
          figure("Total paid expenses", summary.expenses, "money", "Prop, live account and general"),
          figure("Average per month", months ? roundCents(summary.expenses / months) : null, "money", `Over ${months} ${months === 1 ? "month" : "months"}, first to last payment`),
          figure("Recurring", total(recurring), "money", "Paid expenses that repeat"),
          figure("Prop firm share", summary.expenses ? (prop.expenses / summary.expenses) * 100 : null, "percent", "Of all paid expenses"),
        ],
        tables: [
          categoryTable(expenses),
          {
            title: "Prop firm and other expenses",
            columns: [["Kind", "text"], ["Paid", "money"]],
            rows: [["Prop firm", prop.expenses], ["Live account", live.expenses], ["General", summary.general]],
            total: ["Total", summary.expenses],
          },
          monthlyExpenses(expenses), yearlyExpenses(expenses), recurringTable(expenses), reviewTable(expenses, currency),
        ],
        notes: [...notes, NOT_TAX],
        detail,
      };
    case "deductible": {
      const totals = deductibilityTotals(expenses, currency);
      return {
        figures: [
          figure("Confirmed deductible", totals.deductible, "money", `Of ${totals.actual.toFixed(2)} actual expenses`),
          figure("Confirmed non-deductible", totals.nonDeductible, "money", "Your review"),
          figure("Needs review", totals.unreviewed, "money", "Not classified yet"),
          figure("Partial, amount missing", totals.partialMissing, "money", "Full amounts; complete the review"),
        ],
        tables: [reviewTable(expenses, currency), confirmedTable(expenses, currency), categoryTable(expenses), yearlyExpenses(expenses)],
        notes: [...notes, NOT_TAX],
        detail,
      };
    }
    case "general":
      return {
        figures: [
          figure("Paid general expenses", summary.general, "money", "Operating costs"),
          figure("Refunds received", summary.generalRefunds, "money", "General refunds"),
          figure("Recurring", total(recurring), "money", "Paid expenses that repeat"),
          figure("Unpaid", summary.unpaid, "money", "Not counted in any total"),
        ],
        tables: [categoryTable(expenses), monthlyExpenses(expenses), recurringTable(expenses), reviewTable(expenses, currency)],
        notes: [...notes, NOT_TAX],
        detail,
      };
    case "propFinance":
      return {
        figures: [
          figure("Paid prop expenses", prop.expenses, "money", "Settled costs"),
          figure("Payouts received", prop.payouts, "money", "Pending payouts excluded"),
          figure("Net prop cash", prop.net, "signed", "Payouts + refunds − expenses"),
          figure("Prop ROI", prop.roi, "percent", "Net prop cash / paid expenses"),
        ],
        tables: [
          {
            title: "Result by account",
            columns: [["Account", "text"], ["Prop firm", "text"], ["Paid expenses", "money"], ["Payouts", "money"], ["Refunds", "money"], ["Pending (excluded)", "money"], ["Net", "signed"], ["ROI", "percent"]],
            rows: accounts.filter(isProp).map((a) => {
              const own = financialSummary(records.filter((r) => r.account === a.id), currency).prop;
              return [a.label, a.name, own.expenses, own.payouts, own.refunds, own.pending, own.net, own.roi];
            }),
            total: ["Total", "", prop.expenses, prop.payouts, prop.refunds, prop.pending, prop.net, prop.roi],
            empty: "No prop firm accounts in this selection.",
          },
          monthlyCash(records, currency), categoryTable(expenses),
        ],
        notes: [...notes, SEPARATE, MARGIN],
        detail,
      };
    case "liveFinance": {
      const trades = forAccounts(inRange(source.trades, { from, to }), accounts.filter(isLive));
      return {
        figures: [
          figure("Deposits", live.deposits, "money", "Capital transferred in"),
          figure("Withdrawals", live.withdrawals, "money", "Capital transferred out"),
          figure("Net funding", live.net, "signed", "Not trading profit"),
          figure("Account expenses", live.expenses, "money", "Excludes execution fees"),
        ],
        tables: [
          {
            title: "Funding and trading by account",
            columns: [["Account", "text"], ["Deposits", "money"], ["Withdrawals", "money"], ["Net funding", "signed"], ["Account expenses", "money"], ["Net trading P&L (USD)", "signed"]],
            rows: accounts.filter(isLive).map((a) => {
              const own = financialSummary(records.filter((r) => r.account === a.id), currency).live;
              const stats = tradeStats(forAccounts(trades, [a]));
              return [a.label, own.deposits, own.withdrawals, own.net, own.expenses, stats.count ? stats.net : null];
            }),
            empty: "No live trading accounts in this selection.",
          },
          monthlyExpenses(expenses, records),
        ],
        notes: [...notes, "Funding is your own capital. It is neither income nor an expense, and trading P&L is reported beside it, never added."],
        detail,
      };
    }
    default:
      return {
        figures: [
          figure("Total paid expenses", summary.expenses, "money", "Prop, live account and general"),
          figure("Payouts received", summary.payouts, "money", "Pending payouts excluded"),
          figure("Net financial result", summary.net, "signed", "Payouts + refunds − paid expenses"),
          figure("Financial ROI", summary.roi, "percent", "Net result / paid expenses"),
        ],
        tables: [
          {
            title: "Income and expenses",
            columns: [["Item", "text"], ["Amount", "signed"]],
            rows: [
              ["Payouts received", summary.payouts],
              ["Prop firm refunds", prop.refunds],
              ["General refunds", summary.generalRefunds],
              ["Other income (no such record type yet)", null],
              ["Prop firm expenses", 0 - prop.expenses],
              ["Live account expenses", 0 - live.expenses],
              ["General expenses", 0 - summary.general],
            ],
            total: ["Net financial result", summary.net],
          },
          {
            title: "Shown separately, not in the result",
            columns: [["Item", "text"], ["Amount", "money"]],
            rows: [["Broker deposits", live.deposits], ["Broker withdrawals", live.withdrawals], ["Pending payouts", summary.pending], ["Unpaid general expenses", summary.unpaid]],
          },
          monthlyCash(records, currency), categoryTable(expenses),
        ],
        notes: [...notes, SEPARATE, MARGIN],
        detail,
      };
  }
}

const TRADING_TYPES: readonly ReportType[] = ["portfolio", "account", "strategy", "analytics"];
export const isTradingReport = (type: ReportType) => TRADING_TYPES.includes(type);

/** The account scope of a financial report: a demo account is never one, so it falls back to all accounts. */
export const financeScopeOf = (accounts: readonly Account[], scope: string) =>
  accounts.some((a) => a.id === scope && isDemo(a)) ? "all" : scope;

/** Any report as figures, tables and notes. Null when the date range is invalid. */
export function buildReport(source: ReportSource, chosen: ReportSettings): BuiltReport | null {
  if (!isValidIsoDate(chosen.from) || !isValidIsoDate(chosen.to) || chosen.from > chosen.to) return null;
  const settings = activeSettings(chosen);
  const trading = isTradingReport(settings.type);
  return {
    title: REPORT_TYPES[settings.type],
    currency: reportingCurrency(),
    ...(trading ? tradingReport(source, settings) : financeReport(source, settings)),
  };
}

type CsvRows = Parameters<typeof toCsv>[0];
const raw = (value: Cell): string | number => (value === null ? "N/A" : typeof value === "number" ? Math.round(value * 10_000) / 10_000 : value);

/** Every figure and table cell as one row each, with unrounded-for-display numbers, so a spreadsheet can filter it. */
export function summaryCsv(report: BuiltReport, { from, to }: ReportSettings): CsvRows {
  const lead = [report.title, from, to, report.currency];
  return [
    ["report", "period_from", "period_to", "currency", "section", "item", "measure", "value"],
    ...report.figures.map((f) => [...lead, "Summary", "", f.label, raw(f.value)]),
    ...report.tables.flatMap((table) =>
      [...table.rows, ...(table.total ? [table.total] : [])].flatMap((row) => {
        // A table may start with a figure, as the risk table does; it then has no item name.
        const named = table.columns[0][1] === "text";
        return table.columns.flatMap(([header], i) => (named && i === 0 ? [] : [[...lead, table.title, named ? raw(row[0]) : "", header, raw(row[i])]]));
      }),
    ),
  ];
}

/**
 * The detail table as the page, the HTML and the PDF show it: the six traceability fields fold into one "Original / rate" column so the
 * table still fits A4 and Letter, and the column is left out when every row is in the reporting currency. The CSV keeps them apart.
 */
export function compactDetail(table: ReportTable): ReportTable {
  const start = table.columns.findIndex(([header]) => header === "Original amount");
  if (start < 0) return table;
  const end = start + TRACE.length;
  const status = start + TRACE.length - 1;
  const converted = table.rows.some((row) => row[status] !== "Same currency");
  const fold = (row: readonly Cell[]): Cell[] => {
    const [amount, currency, rate, date, , state] = row.slice(start, end);
    const text = state === "Same currency" ? "" : String(state).startsWith("Not converted") ? `${currency} ${amount} · no rate for ${date}` : `${currency} ${amount} · ${rate} · ${date}`;
    return [...row.slice(0, start), ...(converted ? [text] : []), ...row.slice(end)];
  };
  return {
    ...table,
    columns: [...table.columns.slice(0, start), ...(converted ? [["Original / rate", "text"] as ReportTable["columns"][number]] : []), ...table.columns.slice(end)],
    rows: table.rows.map(fold),
    ...(table.total && { total: fold(table.total) }),
  };
}

export const detailCsv = ({ detail }: BuiltReport): CsvRows => [detail.columns.map(([header]) => header), ...detail.rows.map((row) => row.map(raw))];

/** Full months and years as a date range. The current one ends today, so a report never claims days still to come. */
export function rangeOf(year: number, month: number | null): { from: string; to: string } {
  const from = `${year}-${String(month === null ? 1 : month + 1).padStart(2, "0")}-01`;
  const last = month === null ? `${year}-12-31` : `${from.slice(0, 8)}${new Date(year, month + 1, 0).getDate()}`;
  return { from, to: from <= DEMO_TODAY && last > DEMO_TODAY ? DEMO_TODAY : last };
}

/** The year and month that a date range stands for; nulls for a custom range. */
export function periodOf({ from, to }: { from: string; to: string }): { year: number | null; month: number | null } {
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7)) - 1;
  const same = (range: { from: string; to: string }) => range.from === from && range.to === to;
  if (!isValidIsoDate(from)) return { year: null, month: null };
  if (same(rangeOf(year, month))) return { year, month };
  return same(rangeOf(year, null)) ? { year, month: null } : { year: null, month: null };
}
