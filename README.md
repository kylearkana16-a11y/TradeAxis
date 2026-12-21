# TradeAxis
An all-in-one trading management platform featuring multi-account portfolio monitoring, prop firm management, expense and payout tracking, P&amp;L calendars, trading journals, strategy analytics, and automated trading account synchronization.

## Run locally

```bash
npm ci
npm run dev
```

The current app is a frontend preview with synthetic data. It needs no database, account or credentials.

The database schema exists (`prisma/`), but no page uses it yet. The official Supabase project is `srrkstlurqsajqsikcwm` (https://srrkstlurqsajqsikcwm.supabase.co).
Plan and status: `docs/backend/implementation-plan.md`. Settings, migrations and backups: `docs/backend/operations.md`.

Checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` (needs a local PostgreSQL 17), and `npm run build` followed by `npm run test:e2e` (uses installed Chrome).
