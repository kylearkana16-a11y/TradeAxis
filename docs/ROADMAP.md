# TradeAxis Roadmap

The owner approved V13 (`docs/design/TradeAxis_UI_Preview_V13.html`) as the final design and a frontend-first sequence.

## Frontend phases

| Phase | Scope | Status |
| --- | --- | --- |
| P1-P2A | Frontend foundation and shared components | Complete, awaiting owner review |
| P1-P2B | Overview | Complete |
| P1-P2C | Accounts and Account Connections | Complete, approved |
| P1-P2D | Prop Firms and Finances | Complete, approved with deferred issues |
| P1-P2E | Calendar and Journal | Complete, approved with deferred issues |
| P1-P2F | Analytics and Strategies | Complete, approved with deferred issues |
| P1-P2G | Certificates, Reports and Imports | Complete, approved with deferred issues |
| P1-P2H | Profile and Settings | Complete, awaiting owner review |
| P1-P2I | Final visual verification | Not started |

Each phase starts only when the owner authorizes it. Details: `docs/frontend-progress.md`.

## Deferred from P1-P2D

- Pending-to-received payout settlement.

Resolved: the full browser regression after the finance test correction.

## Deferred from P1-P2E

- Screenshot storage: browser storage holds about 5 MB in total, so large images may last for the session only.

## Deferred from P1-P2F

- Removing a saved strategy reference image.
- Archiving a strategy.

## Deferred from P1-P2G

- MT5 CSV limitations: statements that list profit, commission and swap separately need a net P&L column first.
- Imported trade corrections: imported trades cannot be edited or removed.
- Saved PDF verification: the PDF saved from the report print window has not been checked.

## Deferred until frontend approval

Authentication, database integration and all backend functionality. These gates still apply when that work begins:

- Supabase PostgreSQL and Auth, with Prisma as the sole migration authority.
- No migration, remote database access, broker connection, push or deployment without owner authorization.
- The financial integrity and security rules in `CLAUDE.md`.

The earlier backend roadmap (server commit `db1b2f3`) is not in this clone. Its requirements remain in force; reconcile
this file with it when the branches are merged, rather than replacing it.
