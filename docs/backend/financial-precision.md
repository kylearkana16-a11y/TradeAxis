# Financial precision policy

Formulas stay as defined in `docs/analytics/metric-definitions.md`. This policy covers storage, calculation and display only.

## Policy

| Value | Stored | Calculated | Shown |
| --- | --- | --- | --- |
| Ledger amounts, balances, equity, margin, sizes | `numeric(20,2)` | Rounded to cents after every sum (`sumBy`) | 2 decimals |
| Trade net P&L, initial and planned risk | `numeric(20,2)` | Same | 2 decimals |
| Commission, swap, fees of a trade | `numeric(20,2)` | Same | 2 decimals |
| Broker deal profit, commission, swap, fee | `numeric(20,8)`, exactly as supplied | Exact decimal, then the trade total is rounded once | Not shown raw |
| Prices | `numeric(20,8)` | Not used in P&L | Up to 5 decimals |
| Lots | `numeric(18,8)` | Same as now | As now |
| Planned RR | `numeric(6,2)` | Average, unrounded | Up to 2 decimals |
| Realized R | Never stored | `net / initial_risk`, unrounded; signed values summed, then rounded for display | Up to 2 decimals |
| Gain, ROI, win rate, retention, margin | Never stored | Unrounded ratio of cent-exact inputs | As now |
| Exchange rate | `numeric(20,10)`, positive, at most 10 integer and 10 decimal digits | Exact decimal (BigInt) original × rate, or ÷ rate for a same-day inverse; rounded once, half away from zero, to the reporting currency's minor units | Rate (trailing zeros trimmed), date and source shown |
| Converted amounts | Never stored | Rounded per record, then summed | 2 decimals; JPY 0 |
| Report exports | Never stored | Same results as the page | CSV and page agree to the cent |

- `real`, `double precision` and `money` are not allowed for financial columns.
- Prisma returns `Decimal`. The DTO mapper converts a 2-decimal value to a `number`. Below about 90 trillion this is exact to the cent, so the
  validated engine runs unchanged. A value outside the safe range is an error, never a silent rounding.
- Input with more than two decimals is refused, as `parseCents` and the CSV review do now. Rounding applies only to totals built from broker deals.
- Different currencies are never added. Since P2G-R a record is converted to the reporting currency with the owner's manually entered rate of
  its own date; without one it is left out and disclosed. No rate API, scheduler or float arithmetic is used. JPY input with decimals is refused.
- SQL checks compare stored totals; they never replace the engine.

## The 1-cent differences

**1. V13 against TradeAxis.** The first account's average win is exactly $208.335. TradeAxis shows $208.34; V13 showed $208.33 because its
unrounded running total had drifted just below the half cent. TradeAxis sums in cents first, so its value is right. The SNR average loss of
−$75.415, shown as −$75.42, is the same case. No change is needed.

**2. Two rounding rules in the code.** Verified on Node 24:

| Value | `roundCents` | `Intl` format, used by `formatUsd` |
| --- | --- | --- |
| 1.005 | 1.00 | 1.01 |
| −1.005 | −1.00 | −1.01 |
| −0.125 | −0.12 | −0.13 |

`roundCents` multiplies a binary value and rounds negative ties toward zero; the display rounds ties away from zero. Sums of cents never end in
a half cent, so totals are safe. The difference can appear only where `roundCents` is applied to a division or product: `ratioOf`, the monthly
expense average in `report-builder.ts`, and the forecast.

**Recommendation:** one rule, half away from zero on the exact decimal value, for display, imports and SQL (`round(numeric, 2)` already does
this). Changing `roundCents` alters validated code, so it needs owner approval, its own commit, and a before-and-after comparison of every
fixture total.

## Reconciliation tests

- Days = weekly totals = month, for P&L and for cash.
- Accounts + general entries = All Finances, per currency.
- Database rows → DTO → engine gives the same result as the same records in memory.
- Sum of deals = trade net, within the single recorded rounding.
- Pending payout, settlement and linked receipt count once.
- Property test: random cent amounts in any order give identical totals.
