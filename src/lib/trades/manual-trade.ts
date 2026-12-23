import type { Account, Trade, TradeSource } from "@/lib/domain/types";
import { parseRatio } from "@/lib/finance/r-multiple";

/** Time zone of typed trade times, and of the closing day (`Trade.date`). Manila has no daylight saving time. */
export const TRADE_TIMEZONE = "Asia/Manila";
const MANILA_OFFSET = "+08:00";
export const MAX_SYMBOL = 30;

/** A manual trade form as typed. Every value is text; an empty optional field stays unknown. */
export interface ManualTradeInput {
  accountId: string;
  symbol: string;
  direction: string;
  lots: string;
  entryPrice: string;
  exitPrice: string;
  stopLoss: string;
  takeProfit: string;
  /** "YYYY-MM-DDTHH:mm" in Manila time. Opening is optional, closing required. */
  openedAt: string;
  closedAt: string;
  /** "net": the amount already includes every cost. "gross": costs are subtracted once, and each must be entered. */
  pnlBasis: string;
  pnl: string;
  /** Costs above zero; a negative swap is interest received. */
  commission: string;
  swap: string;
  otherFees: string;
  initialRisk: string;
  plannedRr: string;
}

export const MANUAL_TRADE_KEYS = [
  "accountId", "symbol", "direction", "lots", "entryPrice", "exitPrice", "stopLoss", "takeProfit", "openedAt", "closedAt", "pnlBasis", "pnl",
  "commission", "swap", "otherFees", "initialRisk", "plannedRr",
] as const satisfies readonly (keyof ManualTradeInput)[];

/** Exact decimal text for every stored number. Null is unknown, never zero. */
export interface ManualTradeColumns {
  accountId: string;
  symbol: string;
  direction: "Buy" | "Sell";
  lots: string | null;
  entryPrice: string | null;
  exitPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  openedAt: Date | null;
  closedAt: Date;
  tradingDay: string;
  commission: string | null;
  swap: string | null;
  fees: string | null;
  recordedNet: string;
  initialRisk: string | null;
  plannedRr: string | null;
}

const fail = (error: string) => ({ error });

/** Signed cents of a typed USD amount with at most two decimals; undefined when invalid. */
export function signedCents(text: string): number | undefined {
  const match = /^([+-]?)(\d{1,15})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return undefined;
  const cents = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] === "-" ? -cents : cents;
}

/** Cents as exact decimal text, e.g. -5 as "-0.05". */
export function centsText(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** A positive decimal with at most `scale` decimals, as typed without leading zeros; null when empty, undefined when invalid. */
function positiveDecimal(text: string, digits: number, scale: number): string | null | undefined {
  const value = text.trim();
  if (!value) return null;
  const match = new RegExp(`^(\\d{1,${digits}})(?:\\.(\\d{1,${scale}}))?$`).exec(value);
  if (!match || !/[1-9]/.test(value)) return undefined;
  return `${match[1].replace(/^0+(?=\d)/, "")}${match[2] ? `.${match[2]}` : ""}`;
}

/** "YYYY-MM-DDTHH:mm" in Manila time as an instant; null when empty, undefined when invalid. */
export function manilaInstant(text: string): Date | null | undefined {
  const value = text.trim();
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined;
  const instant = new Date(`${value}:00${MANILA_OFFSET}`);
  if (Number.isNaN(instant.getTime()) || manilaLocal(instant) !== value) return undefined;
  return instant;
}

/** An instant as "YYYY-MM-DDTHH:mm" in Manila time, for a form field. */
export const manilaLocal = (instant: Date) => new Date(instant.getTime() + 8 * 3600_000).toISOString().slice(0, 16);

/** Validates a manual trade against the workspace's own accounts. The account must be one of them and not archived. */
export function parseManualTrade(input: ManualTradeInput, accounts: readonly Account[], now: Date, keptAccount = ""): { error: string } | { columns: ManualTradeColumns } {
  const account = accounts.find((a) => a.id === input.accountId);
  if (!account || (account.archivedAt && account.id !== keptAccount)) return fail("Choose one of your active trading accounts.");
  const symbol = input.symbol.trim().toUpperCase();
  if (!/^[A-Z0-9._/#-]{1,30}$/.test(symbol)) return fail(`Enter the instrument, e.g. XAUUSD (1–${MAX_SYMBOL} letters or digits).`);
  if (input.direction !== "Buy" && input.direction !== "Sell") return fail("Choose Buy or Sell.");

  const lots = positiveDecimal(input.lots, 10, 8);
  if (lots === undefined) return fail("Position size must be a number of lots above zero, with eight decimals maximum.");
  const prices = (["entryPrice", "exitPrice", "stopLoss", "takeProfit"] as const).map((key) => positiveDecimal(input[key], 12, 8));
  if (prices.includes(undefined)) return fail("Prices must be numbers above zero, with eight decimals maximum.");

  const closedAt = manilaInstant(input.closedAt);
  if (!closedAt) return fail("Enter the closing date and time.");
  const openedAt = manilaInstant(input.openedAt);
  if (openedAt === undefined) return fail("Enter a valid opening date and time, or leave it empty.");
  if (openedAt && openedAt > closedAt) return fail("The trade cannot close before it opened.");
  if (closedAt.getTime() > now.getTime() + 60_000) return fail("A closed trade cannot be dated in the future.");

  const pnl = signedCents(input.pnl);
  if (pnl === undefined) return fail("Enter the P&L in USD, e.g. 245.00 or -50.00, with two decimals maximum.");
  const costs = (["commission", "swap", "otherFees"] as const).map((key) => (input[key].trim() ? signedCents(input[key]) : null));
  if (costs.includes(undefined)) return fail("Costs must be USD amounts with two decimals maximum.");
  const [commission, swap, otherFees] = costs as (number | null)[];
  if ((commission ?? 0) < 0 || (otherFees ?? 0) < 0) return fail("Commission and other fees are costs: enter them as positive amounts.");
  let net: number;
  if (input.pnlBasis === "gross") {
    // A gross result needs every cost, or the net would be guessed. Zero is a valid entry.
    if (costs.includes(null)) return fail("A gross P&L needs commission, swap and other fees (0 when none), so the net is exact.");
    net = pnl - commission! - swap! - otherFees!;
  } else if (input.pnlBasis === "net") net = pnl;
  else return fail("Choose whether the P&L is net or gross of costs.");

  const initialRisk = positiveDecimal(input.initialRisk, 15, 2);
  if (initialRisk === undefined) return fail("Initial risk must be a USD amount greater than zero, with two decimals maximum.");
  const rr = input.plannedRr.trim() ? parseRatio(input.plannedRr) : null;
  if (input.plannedRr.trim() && rr === null) return fail("Enter the planned ratio as 1:2 or 1:5, with a reward above zero.");

  return {
    columns: {
      accountId: account.id,
      symbol,
      direction: input.direction,
      lots,
      entryPrice: prices[0]!,
      exitPrice: prices[1]!,
      stopLoss: prices[2]!,
      takeProfit: prices[3]!,
      openedAt,
      closedAt,
      tradingDay: manilaLocal(closedAt).slice(0, 10),
      commission: commission === null ? null : centsText(commission),
      swap: swap === null ? null : centsText(swap),
      fees: otherFees === null ? null : centsText(otherFees),
      recordedNet: centsText(net),
      initialRisk,
      plannedRr: rr === null ? null : rr.toFixed(2),
    },
  };
}

/** Exact text that confirms a trade's removal. */
export const removalPhrase = (symbol: string) => `REMOVE ${symbol}`;

/** Where a stored trade came from. A manual trade has no broker key; only CSV imports have a batch. */
export function tradeSource(row: { importBatchId: string | null; externalKey: string | null }): TradeSource {
  if (row.importBatchId) return "CSV";
  return row.externalKey ? "Sync" : "Manual";
}

/** A trade as the form shows it again, for a correction. */
export function manualTradeDraft(trade: Trade): ManualTradeInput {
  const text = (value: number | undefined | null) => (value === undefined || value === null ? "" : String(value));
  return {
    accountId: trade.account,
    symbol: trade.symbol,
    direction: trade.direction,
    lots: text(trade.lots),
    entryPrice: text(trade.entryPrice),
    exitPrice: text(trade.exitPrice),
    stopLoss: text(trade.stopLoss),
    takeProfit: text(trade.takeProfit),
    openedAt: trade.openedAt ? manilaLocal(new Date(trade.openedAt)) : "",
    closedAt: trade.closedAt ? manilaLocal(new Date(trade.closedAt)) : "",
    pnlBasis: "net",
    pnl: (trade.recordedNet ?? trade.net).toFixed(2),
    commission: trade.commission === undefined ? "" : trade.commission.toFixed(2),
    swap: trade.swap === undefined ? "" : trade.swap.toFixed(2),
    otherFees: trade.otherFees === undefined ? "" : trade.otherFees.toFixed(2),
    initialRisk: trade.initialRisk ? trade.initialRisk.toFixed(2) : "",
    plannedRr: trade.plannedRr ? `1:${trade.plannedRr}` : "",
  };
}
