import type { Trade, TradeRisk, TradeRisks } from "@/lib/domain/types";
import { parseCents, roundCents } from "./money";

const positive = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);

/** Ratios offered for quick selection. Any other ratio is typed in. */
export const RR_PRESETS = [1, 2, 3, 4, 5, 6, 7, 10] as const;

/** Adds the owner's risk records and result corrections to the trades. An unusable stored value counts as missing. */
export function applyTradeRisks(trades: readonly Trade[], risks: TradeRisks): Trade[] {
  return trades.map((t) => {
    const own = risks[t.id];
    if (!own) return t;
    const { net } = own;
    const corrected = typeof net === "number" && Number.isFinite(net) && net !== t.net;
    return {
      ...t,
      initialRisk: positive(own.initialRisk),
      plannedRr: positive(own.plannedRr),
      plannedRisk: positive(own.plannedRisk),
      plannedReward: positive(own.plannedReward),
      ...(corrected && { net, recordedNet: t.net }),
    };
  });
}

/**
 * Realized net P&L ÷ initial monetary risk; null when the risk is missing or not above zero. Both come from the trade as recorded, in its
 * account's currency (P2G-R), so the reporting currency never changes a trade's R and no exchange rate is applied to either.
 */
export function realizedR(trade: Pick<Trade, "net" | "initialRisk" | "native">): number | null {
  const own = trade.native ?? trade;
  const risk = positive(own.initialRisk);
  return risk === null ? null : own.net / risk;
}

export interface RSummary {
  /** Sum of the trade-level values; null when no trade has one. */
  total: number | null;
  /** Trades that have a realized R. */
  covered: number;
  count: number;
}

/** Trades without an initial risk are left out and counted, never treated as 0R. Planned ratios are never summed. */
export function summarizeR(trades: readonly Trade[]): RSummary {
  const values = trades.map(realizedR).filter((r) => r !== null);
  return { total: values.length ? values.reduce((sum, r) => sum + r, 0) : null, covered: values.length, count: trades.length };
}

export const isPartialR = (r: RSummary) => r.covered < r.count;

export interface TradeRiskInput {
  initialRisk: string;
  plannedRr: string;
  plannedRisk?: string;
  plannedReward?: string;
  /** Net realized P&L after costs, signed. */
  net?: string;
}

/** Reward per 1 of risk, to two decimals. */
export const ratioOf = (risk: number, reward: number) => roundCents(reward / risk);

/** "1:2.5" as 2.5; null when it is not a ratio above zero. */
export function parseRatio(text: string): number | null {
  const match = /^1\s*:\s*(\d{1,4}(?:\.\d{1,2})?)$/.exec(text.trim());
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}

/** An optional USD amount above zero; undefined when it is not valid. */
function amountOf(text: string | undefined): number | null | undefined {
  if (!text?.trim()) return null;
  const cents = parseCents(text);
  return cents ? cents / 100 : undefined;
}

/** Validates the risk form. Empty fields clear the saved value. `recordedNet` is the result of the source record. */
export function parseTradeRisk(input: TradeRiskInput, recordedNet?: number): { error: string } | { risk: TradeRisk } {
  const initialRisk = amountOf(input.initialRisk);
  if (initialRisk === undefined) return { error: "Initial risk must be a USD amount greater than zero, with two decimals maximum." };
  const [plannedRisk, plannedReward] = [amountOf(input.plannedRisk), amountOf(input.plannedReward)];
  if (plannedRisk === undefined || plannedReward === undefined) return { error: "Planned risk and reward must be USD amounts greater than zero, with two decimals maximum." };
  const typed = parseRatio(input.plannedRr);
  if (input.plannedRr.trim() && typed === null) return { error: "Enter the planned ratio as 1:2 or 1:5, with a reward above zero." };
  const implied = plannedRisk && plannedReward ? ratioOf(plannedRisk, plannedReward) : null;
  if (implied !== null && !(implied > 0)) return { error: "The planned reward is too small for this risk." };
  if (typed !== null && implied !== null && Math.abs(typed - implied) > 0.011) {
    return { error: `The planned amounts give 1:${implied}, not 1:${typed}. Change the ratio or an amount.` };
  }
  const netText = (input.net ?? "").trim().replace("\u2212", "-");
  if (netText && !/^[+-]?\d{1,9}(\.\d{1,2})?$/.test(netText)) return { error: "Net realized P&L must be a USD amount with two decimals maximum, e.g. -83.33." };
  const net = netText ? Number(netText) : null;
  return {
    risk: {
      initialRisk,
      plannedRr: typed ?? implied,
      ...(plannedRisk && { plannedRisk }),
      ...(plannedReward && { plannedReward }),
      ...(net !== null && recordedNet !== undefined && net !== recordedNet && { net }),
    },
  };
}

export const formatPlannedRr = (rr: number | null | undefined) => (positive(rr) === null ? "N/A" : `1:${rr}`);
