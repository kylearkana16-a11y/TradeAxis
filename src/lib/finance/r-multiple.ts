import type { Trade, TradeRisk, TradeRisks } from "@/lib/domain/types";
import { parseCents } from "./money";

const positive = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);

/** Adds the owner's risk records to the trades. An unusable stored value counts as missing. */
export function applyTradeRisks(trades: readonly Trade[], risks: TradeRisks): Trade[] {
  return trades.map((t) =>
    t.id in risks ? { ...t, initialRisk: positive(risks[t.id]?.initialRisk), plannedRr: positive(risks[t.id]?.plannedRr) } : t,
  );
}

/** Realized net P&L ÷ initial monetary risk; null when the risk is missing or not above zero. */
export function realizedR(trade: Pick<Trade, "net" | "initialRisk">): number | null {
  const risk = positive(trade.initialRisk);
  return risk === null ? null : trade.net / risk;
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

/** Validates the risk form. Empty fields clear the saved value. */
export function parseTradeRisk(input: { initialRisk: string; plannedRr: string }): { error: string } | { risk: TradeRisk } {
  const riskText = input.initialRisk.trim();
  const rrText = input.plannedRr.trim();
  const cents = riskText ? parseCents(riskText) : null;
  if (riskText && !cents) return { error: "Initial risk must be a USD amount greater than zero, with two decimals maximum." };
  const ratio = /^1\s*:\s*(\d{1,4}(?:\.\d{1,2})?)$/.exec(rrText);
  if (rrText && !(ratio && Number(ratio[1]) > 0)) return { error: "Enter the planned ratio as 1:2 or 1:5, with a reward above zero." };
  return { risk: { initialRisk: cents ? cents / 100 : null, plannedRr: ratio ? Number(ratio[1]) : null } };
}

export const formatPlannedRr = (rr: number | null | undefined) => (positive(rr) === null ? "N/A" : `1:${rr}`);
