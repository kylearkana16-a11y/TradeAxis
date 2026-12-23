# Data contracts

Types: `src/lib/domain/types.ts`. Storage keys and the persistence boundary: `src/lib/storage/workspace-repository.ts`. `useWorkspace` merges
the synthetic fixtures with owner data once; every page reads that result.

- **Trade:** `date` is the closing day in Asia/Manila. `openedAt` and `closedAt` are UTC instants, with `sourceTimezone` beside them. Prices,
  lots, pips, commission, swap and initial risk are optional; a missing value stays missing. Sample trades carry synthetic times and costs.
- **Saved trade (P2F, personal mode):** from `trades` through `toTrade`. `net` = corrected net or recorded net; `commission`, `swap` and
  `otherFees` are the recorded costs and `fees` their sum, null when none was recorded. `source` is Manual, CSV or Sync. A manual P&L is
  net (costs not subtracted again) or gross (every cost entered, subtracted once). Removed trades are not read. `strategyId`, risk and
  plan come with the trade, so `attribution` and `tradeRisks` stay empty. Journal entries carry notes and lessons; images are not saved.
- **Account inputs:** `size` (prop allocation), `balance` with `observedAt` (snapshot), `openingBalance` and `openedOn`. The opening balance is
  used only without a snapshot. The edit and setup forms accept both.
- **Risk inputs:** `tradeRisks` holds the initial risk, planned ratio, planned amounts and an optional corrected net result. `recordedNet` keeps
  the source value on the merged trade. Sample trades carry risk and prices that agree with their results; a few have none on purpose.
- **Cash record:** one record has one `group`, which alone decides how it counts. Pending payouts and unpaid expenses have groups of their
  own, so no total can include them by mistake. A general record may have no account (`account: ""`). In personal mode records come from
  `ledger_entries` (P2E). A demo account holds no account-specific record; a general record linked to one counts once in All Finances.
- **Payout settlement (P2E.1):** a pending payout is the request; `settlements[pendingId]` lists its receipts (`Settlement`: id, amount,
  date, optional linked ledger record, reference, notes, reversal). Net received = sum of receipts that are not reversed; outstanding =
  requested − net received; status Pending (0), Partially Received (0 < net < requested), Fully Received (net = requested), always derived.
  Sums run in whole cents. A receipt above the outstanding balance is refused; an overpayment or a changed request needs its own
  reconciliation. `applySettlements` shows each receipt as received cash on its own date, a partly received request at its outstanding
  balance (`requested` keeps the original), and drops a fully received one, so no amount counts twice. A browser setting saved before
  P2E.1 (one complete settlement) is read as one receipt of the whole amount.
- **Reversal:** once per receipt, with a reason. A recording error never counts in any period; the receipt and reason stay. Returned money
  keeps the receipt in its own month and adds a negative received payout ("Payout reversal") on the date the money went back, so earlier
  months are never rewritten and the cumulative totals reconcile. A request with receipts, and a linked received payout, are never deleted
  on their own; only the account's permanent deletion removes them.
- **Deductibility:** Needs review, Deductible (full amount), Partially deductible, Non-deductible (zero). A partial review stores one value,
  `deductibleAmount` (entered as an amount or a percentage, rounded once to cents, above 0 and below the expense); the percentage is derived.
  A partial review without it (saved before P2E.1) is unquantified: counted in neither confirmed total and flagged for review. Deductible
  totals sum Deductible in full plus confirmed partial parts. The classification never changes actual expenses, cash, P&L, ROI or margins.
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
