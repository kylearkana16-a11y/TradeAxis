# Data contracts

Types: `src/lib/domain/types.ts`. Storage keys and the persistence boundary: `src/lib/storage/workspace-repository.ts`. `useWorkspace` merges
the synthetic fixtures with owner data once; every page reads that result.

- **Trade:** `date` is the closing day in Asia/Manila. `openedAt` and `closedAt` are UTC instants, with `sourceTimezone` beside them. Prices,
  lots, pips, commission, swap and initial risk are optional; a missing value stays missing. Sample trades carry synthetic times and costs.
- **Account inputs:** `size` (prop allocation), `balance` with `observedAt` (snapshot), `openingBalance` and `openedOn`. The opening balance is
  used only without a snapshot. The edit and setup forms accept both.
- **Risk inputs:** `tradeRisks` holds the initial risk, planned ratio, planned amounts and an optional corrected net result. `recordedNet` keeps
  the source value on the merged trade. Sample trades carry risk and prices that agree with their results; a few have none on purpose.
- **Cash record:** one record has one `group`, which alone decides how it counts. Pending payouts and unpaid expenses have groups of their
  own, so no total can include them by mistake. A general record may have no account (`account: ""`). In personal mode records come from
  `ledger_entries` (P2E). A demo account holds no account-specific record; a general record linked to one counts once in All Finances.
- **Archive:** `archived` maps an account to its date. Nothing else changes.
- **Permanent deletion:** `cascadeDelete` removes what only the account owns. `deletedAccounts` and `deletedCash` keep deleted sample
  records out after a reload.

## Backend requirements (not built)

Design: `docs/backend/`.

- MT5 trade synchronization with UTC times, prices, lots, commission and swap.
- Historical equity and margin snapshots per account.
- Authentication and account ownership checks on every record.
- Private file storage for receipts, certificates and screenshots.
- Transactional cascade deletion, durable persistence, and an audit and correction history.
- Currency conversion rates by date, before any total may mix currencies.
