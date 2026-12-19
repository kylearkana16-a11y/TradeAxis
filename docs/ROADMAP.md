# TradeAxis Roadmap

The owner approved V13 (`docs/design/TradeAxis_UI_Preview_V13.html`) as the final design and a frontend-first sequence.

## Frontend phases

| Phase | Scope | Status |
| --- | --- | --- |
| P1-P2A | Frontend foundation and shared components | Complete, awaiting owner review |
| P1-P2B | Overview | Not started; shared parts exist |
| P1-P2C | Accounts and Account Connections | Not started; shared parts exist |
| P1-P2D | Prop Firms and Finances | Not started; cash logic exists |
| P1-P2E | Calendar and Journal | Not started; calendar component exists |
| P1-P2F | Analytics and Strategies | Not started; attribution logic exists |
| P1-P2G | Certificates, Reports and Imports | Not started; file helpers exist |
| P1-P2H | Profile and Settings | Not started; profile store exists |
| P1-P2I | Final visual verification | Not started |

Each phase starts only when the owner authorizes it. Details: `docs/frontend-progress.md`.

## Deferred until frontend approval

Authentication, database integration and all backend functionality. These gates still apply when that work begins:

- Supabase PostgreSQL and Auth, with Prisma as the sole migration authority.
- No migration, remote database access, broker connection, push or deployment without owner authorization.
- The financial integrity and security rules in `CLAUDE.md`.

The earlier backend roadmap (server commit `db1b2f3`) is not in this clone. Its requirements remain in force; reconcile
this file with it when the branches are merged, rather than replacing it.
