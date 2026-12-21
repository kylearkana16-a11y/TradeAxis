import { isPartialR } from "@/lib/finance/r-multiple";
import { REALIZED_R_MISSING, type TradeStats } from "@/lib/finance/trading";
import { formatPercent, formatR, formatUsd } from "@/lib/format";
import { StatLine } from "./primitives";

/** Total realized R, naming the trades it leaves out. */
export const realizedRText = ({ r }: TradeStats) =>
  r.total === null ? REALIZED_R_MISSING : formatR(r.total) + (isPartialR(r) ? ` · ${r.covered} of ${r.count} trades` : "");

/** Win/loss detail, expectancy and realized R for one set of closed trades. */
export function TradeStatistics({ stats }: { stats: TradeStats }) {
  return (
    <>
      <StatLine label="Wins / losses / BE" value={`${stats.wins} / ${stats.losses} / ${stats.breakEven}`} />
      <StatLine label="Average win" value={formatUsd(stats.averageWin, true)} />
      <StatLine label="Average loss" value={formatUsd(stats.averageLoss, true)} />
      <StatLine label="Expectancy per trade" value={stats.expectancy === null ? "N/A" : formatUsd(stats.expectancy, true)} />
      <StatLine label="Profit retention" value={formatPercent(stats.profitRetention)} />
      <StatLine label="Execution costs" value={formatUsd(stats.fees)} />
      <StatLine label="Realized R" value={realizedRText(stats)} />
    </>
  );
}
