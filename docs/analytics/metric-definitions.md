# Metric definitions

One definition per metric. Code: `src/lib/finance/trading.ts` (trade statistics), `src/lib/analytics/` (returns, sessions, streaks, periods)
and `src/lib/finance/cash.ts` (cash). Pages never compute their own version. A metric without its inputs is unavailable, never zero.

## Trades

All trade results are net realized P&L in USD, after execution costs, on the closing day in Asia/Manila.

| Metric | Definition |
| --- | --- |
| Gross profit / gross loss | Sum of winning / losing net results |
| Win rate | Wins ÷ all closed trades, break-even included |
| Profit factor | Gross profit ÷ absolute gross loss; N/A without a loss |
| Average win / loss | Gross profit ÷ wins; gross loss ÷ losses |
| Expectancy | Net P&L ÷ closed trades |
| Realized R | Net P&L ÷ initial risk, per trade. Trades without a risk are left out and the coverage is shown |
| Planned RR | Owner's plan. Only averaged, never summed and never mixed with realized R |
| Duration | Closing minus opening time, averaged over the trades that have both |
| Commission, swap, lots, pips | Totals only when every trade has the value |
| P&L drawdown | Largest fall of cumulative realized P&L from its peak (starting at zero), by closing day, in USD |
| Recovery factor | Net P&L ÷ P&L drawdown; N/A without a fall |

## Account returns (one account at a time)

Base of a trading day:

- **Live:** balance before the day plus that day's deposits. Withdrawals count after the day. The balance history is derived from the latest
  balance snapshot by undoing recorded trades and transfers. It is arithmetic on recorded data, not a broker history.
- **Prop:** nominal allocation plus earlier realized P&L. The allocation is not a deposit, and payouts are not modeled.

| Metric | Definition |
| --- | --- |
| Gain | Chain-linked daily returns: Π(1 + P&L ÷ base) − 1. Transfers never count as performance |
| Absolute gain | Net P&L ÷ capital put in. Prop: allocation. Live: balance at the start of the range plus its deposits |
| Daily / monthly compound gain | Geometric mean of the gain per trading day / per calendar month with trades. Not an average of P&L, and not projected |
| Drawdown | Fall of the growth curve from its peak, from closed trades only. Equity drawdown needs equity snapshots |
| Variability, Sharpe ratio | Deviation of daily returns; mean ÷ deviation, not annualized, no risk-free rate. At least 20 trading days |

Gains of several accounts are not averaged, and returns are not split by instrument or strategy. Both read unavailable.

## Cash

| Metric | Definition |
| --- | --- |
| Net prop cash, Prop ROI | Received payouts + received refunds − paid prop expenses; ÷ paid prop expenses |
| All Finances expenses | Paid prop expenses + live account expenses + paid general expenses |
| Net financial result | Received payouts + received refunds − all paid expenses |
| Financial ROI | Net financial result ÷ all paid expenses; N/A when nothing was paid |
| Net funding | Broker deposits − withdrawals. A capital transfer, neither income nor expense |

Pending payouts and unpaid expenses are shown apart and never counted. Amounts in another currency are never added to USD totals.

## Sessions

Local business hours on local weekdays, so daylight saving follows the time zone: Sydney 08:00–17:00, Tokyo 09:00–18:00, London
08:00–17:00, New York 08:00–17:00. A trade counts once, by its opening time, in the session that opened most recently. Overlaps are counted
beside the totals.

## Streaks

Trades are ordered by closing day, closing time and id. A break-even result ends a streak and never starts one. Day streaks use the net
result of each trading day; days without trades are skipped.

## Periods

A period runs to the reporting date and is compared with the same elapsed part of the period before it.

## Unavailable

| Metric | Needs |
| --- | --- |
| Historical equity, equity drawdown, margin | Broker snapshots |
| MAE / MFE | Intratrade price data |
| Risk of ruin | An approved, validated model |
| Profit margin | An approved definition of its denominator |
