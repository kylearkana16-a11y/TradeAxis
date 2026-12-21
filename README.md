# TradeAxis
An all-in-one trading management platform featuring multi-account portfolio monitoring, prop firm management, expense and payout tracking, P&amp;L calendars, trading journals, strategy analytics, and automated trading account synchronization.

## Run locally

```bash
npm install
npm run dev
```

The current app is a frontend preview with synthetic data. It needs no database, account or credentials.

The backend is planned, not built. Its official Supabase project is `srrkstlurqsajqsikcwm` (https://srrkstlurqsajqsikcwm.supabase.co); the app does not connect to it yet.
Plan and status: `docs/backend/implementation-plan.md`.

Checks: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` followed by `npm run test:e2e` (uses installed Chrome).
