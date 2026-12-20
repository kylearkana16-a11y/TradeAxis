import type { TradeStats } from "@/lib/finance/trading";
import { formatPercent, plural } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Share of winning, losing and break-even trades. Each segment is proportional to its trade count. */
export function OutcomeBar({ stats }: { stats: TradeStats }) {
  const { count, wins, losses, breakEven } = stats;
  if (!count) return <p className="m-0 text-xs text-muted-foreground">No matching trades.</p>;
  const outcomes = [
    { name: "Wins", trades: wins, color: "bg-positive" },
    { name: "Losses", trades: losses, color: "bg-negative" },
    { name: "Break-even", trades: breakEven, color: "bg-muted-foreground/60" },
  ];
  return (
    <div role="group" aria-label={`Trade outcomes across ${plural(count, "trade")}`}>
      <div className="flex h-2.5 gap-0.5" aria-hidden="true">
        {outcomes.map(({ name, trades, color }) =>
          trades ? <span key={name} title={`${name}: ${plural(trades, "trade")}`} className={cn("min-w-1 rounded-[3px]", color)} style={{ flex: trades }} /> : null,
        )}
      </div>
      <dl className="mt-3 mb-0 grid grid-cols-3 gap-3">
        {outcomes.map(({ name, trades, color }) => (
          <div key={name}>
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn("size-2 shrink-0 rounded-[2px]", color)} aria-hidden="true" />
              {name}
            </dt>
            <dd className="m-0 mt-0.5 text-sm font-semibold tabular-nums">
              {trades} <span className="text-xs font-normal text-muted-foreground">{formatPercent((trades / count) * 100)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
