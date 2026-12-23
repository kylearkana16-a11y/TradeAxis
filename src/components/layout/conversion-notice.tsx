"use client";

import Link from "next/link";
import { Notice } from "@/components/common/primitives";
import type { ConversionGap } from "@/lib/finance/fx";
import { formatMoney, plural } from "@/lib/format";
import { useWorkspace } from "@/state/workspace-store";

const describe = (gaps: readonly ConversionGap[], noun: string) =>
  gaps.map((g) => `${formatMoney(g.total, g.currency, true)} in ${plural(g.count, noun)}`).join(", ");

/**
 * P2G-R: on every page while some amounts have no exchange rate for their date. Those amounts keep their original currency and stay out
 * of the reporting-currency totals, which are therefore partial; they are listed here by currency, never dropped silently or shown as 0.
 */
export function ConversionNotice() {
  const { gaps, reportingCurrency } = useWorkspace();
  if (!gaps.cash.length && !gaps.trades.length) return null;
  const parts = [
    ...(gaps.cash.length ? [`financial records: ${describe(gaps.cash, "record")}`] : []),
    ...(gaps.trades.length ? [`trades (net P&L): ${describe(gaps.trades, "trade")}`] : []),
  ];
  return (
    <div role="status" className="conversion-notice">
      <Notice className="mb-4">
        <strong>{`Incomplete conversion: totals in ${reportingCurrency} are partial.`}</strong>{" "}
        {`Not converted, missing the exchange rate of their date: ${parts.join("; ")}. `}
        <Link href="/settings?tab=workspace">Add the rates in Settings</Link>
      </Notice>
    </div>
  );
}
