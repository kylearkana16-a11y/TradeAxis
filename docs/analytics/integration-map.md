# Integration map

Records flow one way: storage and fixtures → `useWorkspace` → shared calculations → pages. Changing a record updates every page below.

| Source | Shared calculation | Used by |
| --- | --- | --- |
| Trades | `tradeStats`, `analyze` | Overview, Accounts, Journal, Calendar, Analytics, Strategies, Goals, Reports |
| Trades + balance snapshot or opening balance + transfers | `portfolioReturns`, `portfolioDailyReturns`, `portfolioBalance` | Overview, account details, calendars, period tables, monthly analytics, risk, reports |
| Trades | `sessionOf`, `tradeStreaks`, `dayStreaks` | Analytics, month details |
| Cash records | `propCash`, `liveFunding`, `financialSummary` | Overview, Finances, Prop Firms, Reports |
| Trades + cash | `activityFor`, `monthlyValues` | Calendars, monthly analytics |
| All records | `buildReport` | Reports: page, HTML, PDF and CSV |
| Goals + trades + cash | `goals.ts` | Analytics and account goals |

General expenses reach only cash figures. They never reach trading P&L, equity, win rate, profit factor or R.
