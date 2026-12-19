import type { CashGroup, CashRecord, CashStatus } from "@/lib/domain/types";

type Row = [date: string, account: string, kind: string, amount: number, group: CashGroup, status: CashStatus];

const rows: Row[] = [
  ["2026-11-24", "old", "Evaluation fee", 399, "expense", "Paid"],
  ["2026-12-01", "acg", "Activation fee", 149, "expense", "Paid"],
  ["2026-12-02", "eval", "Evaluation fee", 399, "expense", "Paid"],
  ["2026-12-04", "old", "Reset fee", 99, "expense", "Paid"],
  ["2026-12-08", "acg", "Payout", 1250, "payout", "Received"],
  ["2026-12-10", "old", "Refund", 99, "refund", "Received"],
  ["2026-12-17", "acg", "Payout", 1000, "payout", "Received"],
  ["2026-12-18", "acg", "Payout", 750, "pending", "Pending"],
  ["2026-12-03", "personal", "Deposit", 500, "transfer", "Settled"],
  ["2026-12-05", "personal", "TradingView", 29, "overhead", "Paid"],
  ["2026-12-03", "edge", "Evaluation fee", 199, "expense", "Paid"],
];

export const fixtureCash: CashRecord[] = rows.map(([date, account, kind, amount, group, status], i) => ({
  id: `C-${i + 1}`,
  date,
  account,
  kind,
  amount,
  group,
  status,
  source: "Synthetic",
}));
