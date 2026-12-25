import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

const text = (side: string) => side.charAt(0).toUpperCase() + side.slice(1).replace(/_/g, " ");

/** True for "Buy", "buy_limit", "Long"; false for every sell. */
export const isBuy = (side: string) => /^(buy|long)/i.test(side);

/** Trading direction, the same everywhere: BUY green, SELL red, never influenced by the result. The word and the arrow say it without colour.
 * Not a status badge: a status never uses these classes and a direction never those. */
export function SideBadge({ side }: { side: string }) {
  const buy = isBuy(side);
  const Icon = buy ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("side-badge", buy ? "buy" : "sell")} data-side={buy ? "buy" : "sell"}>
      <Icon aria-hidden="true" />
      {text(side)}
    </span>
  );
}
