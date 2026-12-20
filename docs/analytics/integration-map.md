# Integration map

Records flow one way: storage and fixtures → `useWorkspace` → shared calculations → pages. Changing a record updates every page below.

| Source | Shared calculation | Used by |
| --- | --- | --- |
| Trades | `tradeStats`, `analyze` | Overview, Accounts, Journal, Calendar, Analytics, Strategies, Goals, Reports |
| Trades + balance snapshot + transfers | `accountReturns`, `balanceHistory` | Account details, calendars, period tables, monthly analytics |
| Trades | `sessionOf`, `tradeStreaks`, `dayStreaks` | Analytics, month details |
| Cash records | `propCash`, `liveFunding`, `financialSummary` | Overview, Finances, Prop Firms, Reports |
| Trades + cash | `activityFor`, `monthlySeries` | Calendars, monthly analytics |

General expenses reach only cash figures. They never reach trading P&L, equity, win rate, profit factor or R.
