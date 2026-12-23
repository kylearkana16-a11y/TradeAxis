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
| Profit retention | Net P&L ÷ gross profit × 100, both after costs. Shows how much of the winning trades' profit is kept. Below zero after a net loss, never clamped; N/A without a winning trade. Works for every account scope and for a strategy. The chart shows it to date, from the first winning day |
| Average win / loss | Gross profit ÷ wins; gross loss ÷ losses |
| Expectancy | Net P&L ÷ closed trades |
| Realized R | Net P&L ÷ initial risk, per trade, then added up. Trades without a positive risk are left out, never 0R, and the coverage is shown. $100 risk, 1:5 planned, $350 earned: +3.5R |
| Planned RR | Planned reward ÷ planned risk, or the ratio the owner chose. Averaged over the trades that have one, never summed and never mixed with realized R |
| Achieved RR (one trade) | Net profit of a winning trade ÷ original monetary risk, shown as 1:x. A loss, a break-even or a missing risk is N/A. Never replaces the signed realized R |
| Risk % (one trade) | Original monetary risk ÷ the account's nominal size × 100. N/A without either value |
| Trade outcome | Win, Loss or Break-even by the sign of the net realized P&L after costs |
| Corrected result | An owner may correct a net P&L in the trade's details. The recorded value stays visible and every figure uses the correction |
| Duration | Closing minus opening time, averaged over the trades that have both |
| Commission, swap, lots, pips | Totals only when every trade has the value |
| P&L drawdown | Largest fall of cumulative realized P&L from its peak (starting at zero), by closing day, in USD |
| Recovery factor | Net P&L ÷ P&L drawdown; N/A without a fall |

## Returns

Base of one account on a trading day:

- **Live:** balance before the day plus that day's deposits. Withdrawals count after the day. The balance history is derived from the latest
  balance snapshot by undoing recorded trades and transfers, or starts from the owner's opening balance when there is no snapshot. It is arithmetic on recorded data, not a broker history.
- **Prop:** nominal allocation plus earlier realized P&L. The allocation is not a deposit, and payouts are not modeled.

**Several accounts are one portfolio.** The return of a day is the P&L of all accounts ÷ the capital of all accounts at work that day.
Percentages of accounts are never added or averaged. An account is at work from its opening day, or its first record if earlier; a breached
account until its last trade. An account that joins adds capital, like a deposit, and is not performance. Firm allocations are trading
capital, not owned capital, and the chart says so. Accounts without a base are left out and counted. These are realized returns on closed
trades, never labeled as equity returns.

| Metric | Definition |
| --- | --- |
| Balance | One account: the derived history. Several: the sum of the dated balances of the accounts that have one, each from its first day |
| Gain | Chain-linked daily returns: Π(1 + P&L ÷ base) − 1. Transfers never count as performance |
| Absolute gain | Net P&L ÷ capital put in. Prop: allocation. Live: balance at the start of the range plus its deposits |
| Daily / monthly compound gain | Geometric mean of the gain per trading day / per calendar month with trades. Not an average of P&L, and not projected |
| Drawdown | Fall of the growth curve from its peak, from closed trades only. Equity drawdown needs equity snapshots |
| Variability, Sharpe ratio | Deviation of daily returns; mean ÷ deviation, not annualized, no risk-free rate. At least 20 trading days |

Returns and balances are not split by instrument or strategy, because capital is not allocated to one. They read unavailable.

## Cash

| Metric | Definition |
| --- | --- |
| Net prop cash, Prop ROI | Received payouts + received refunds − paid prop expenses; ÷ paid prop expenses |
| All Finances expenses | Paid prop expenses + live account expenses + paid general expenses |
| Net financial result | Received payouts + received refunds − all paid expenses |
| Financial ROI | Net financial result ÷ all paid expenses; N/A when nothing was paid |
| Financial profit margin | Net financial result ÷ recognized financial income × 100. Received payouts are the only recognized income: pending payouts, refunds, deposits and withdrawals are not. Refunds lower costs. N/A without a received payout, so live trading has none; a prop account uses its own records. Monthly Analytics and financial reports only. Never a trading return: that is profit retention |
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

## Calendar

- A week runs Monday to Sunday. Its total counts only the days of the visible month.
- The monthly total is the sum of its days, so weekly totals always add up to it.
- Gain in a cell is the chain-linked gain of those days, for the accounts in scope. Daily percentages are never added up.
- Days, weekly totals and the monthly summary show only the figures of the chosen display. Net P&L days also count their trades.
- Colour follows the figure shown, rounded as shown. With P&L and R together each has its own colour, and the cell is neutral when they disagree.
- P&L and R can disagree: risks differ between trades, or a trade has no initial risk. One notice per month gives the R coverage.
- Cash flow is the figure of the Overview card and Monthly Analytics for the same finance type. The day page lists its parts and pending payouts.

## Groups

- Hour uses the opening time on the Asia/Manila clock. Weekday and month use the closing day, as the calendar does.
- A trade without an opening time is counted under "Unknown", so every breakdown adds up to the total.

## Monthly analytics

- One chart, `charts/monthly-chart.tsx`, serves the Overview, an account and a strategy. All read `lib/analytics/monthly.ts`. The account
  table below its chart shows the same months.
- Follows the finance scope, account and strategy of the page, as the Performance chart does. Net P&L is the net profit and the realized P&L of a
  month: both are the same figure here.
- Month-end balance is the last known balance of the month; the current month shows the balance so far.
- A strategy scope has no gain, balance, cash, expenses or financial profit margin. It has profit retention.
- Trading metrics use the closing month, expenses the payment month, cash flow the same records as the Overview card.
- A future month, a month without records and an unsupported metric have no bar and read unavailable. They are never shown as zero.

## Goals

- Progress is calculated from records on every view and never stored.
- Daily loss is the largest net loss of one closing day, Asia/Manila. Overall loss is measured from the starting balance or from the highest
  realized profit; the owner chooses. No firm's drawdown or reset rule is assumed.
- Closed trades only. Open positions are unknown without a broker connection, so a limit here is not the firm's official count.

## Forecast

Hypothetical. The average result per trade is win rate × average win − loss rate × average loss, applied once per trade to a fixed amount,
to a percentage of the starting balance, or to a percentage of the running balance. It shows one average path. It is not a simulation, a prediction or a risk-of-ruin estimate.

## Reports

- `buildReport` makes the figures, tables and records of every report type. The page, HTML, PDF, summary CSV and detail CSV all read that one
  result. The Portfolio Performance report keeps its own layout and account CSV.
- A financial report covers one currency. Records in other currencies are left out and counted in a note.
- Average monthly expense divides by every calendar month from the first to the last payment, including months without one.
- An account, firm or account type filter leaves out records without a linked account, because they belong to the whole business.
- Partially deductible shows full amounts. The deductible part is not recorded. The review is the owner's own and not tax advice.

## Unavailable

| Metric | Needs |
| --- | --- |
| Historical equity, equity drawdown, margin | Broker snapshots |
| MAE / MFE | Intratrade price data |
| Risk of ruin | An approved, validated model |
| Financial profit margin of live trading | Recognized income. A withdrawal is capital until it is classified otherwise |
| Pips | A recorded pip value per symbol |
