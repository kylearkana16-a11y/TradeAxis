-- P2E.1: a pending payout may be received in several receipts, a receipt may be reversed once, and a partially deductible expense may
-- hold its confirmed deductible amount. Forward only: columns, checks, one index swap, a guard trigger and narrower update grants.
-- No row is removed. An existing settlement is the complete receipt of its pending payout: its amount is that of its linked receipt
-- entry, or else the requested amount it settled. Existing partial reviews keep no amount (unquantified), nothing is assumed.

-- One request, many receipts. A receipt entry still settles at most one request (unique key kept).
DROP INDEX "app"."payout_settlements_workspace_id_pending_entry_id_key";
CREATE INDEX "payout_settlements_workspace_id_pending_entry_id_idx" ON "app"."payout_settlements"("workspace_id", "pending_entry_id");

-- AlterTable
ALTER TABLE "app"."payout_settlements" ADD COLUMN "amount" DECIMAL(20,2),
ADD COLUMN "notes" TEXT,
ADD COLUMN "reference" TEXT,
ADD COLUMN "reversal_date" DATE,
ADD COLUMN "reversal_kind" TEXT,
ADD COLUMN "reversal_reason" TEXT,
ADD COLUMN "reversed_at" TIMESTAMPTZ(6);

ALTER TABLE "app"."ledger_entries" ADD COLUMN "deductible_amount" DECIMAL(20,2);

UPDATE "app"."payout_settlements" s
SET amount = COALESCE(
    (SELECT r.amount FROM "app"."ledger_entries" r WHERE r.workspace_id = s.workspace_id AND r.id = s.receipt_entry_id),
    (SELECT p.amount FROM "app"."ledger_entries" p WHERE p.workspace_id = s.workspace_id AND p.id = s.pending_entry_id));

ALTER TABLE "app"."payout_settlements" ALTER COLUMN "amount" SET NOT NULL;

ALTER TABLE "app"."payout_settlements"
    ADD CONSTRAINT "payout_settlements_amount_check" CHECK (amount > 0),
    ADD CONSTRAINT "payout_settlements_text_check" CHECK (length(reference) <= 500 AND length(notes) <= 500),
    -- error: recorded by mistake, never counts, no date. returned: money went back on reversal_date, on or after the receipt.
    ADD CONSTRAINT "payout_settlements_reversal_check" CHECK (COALESCE(
        (reversal_kind IS NULL AND reversal_reason IS NULL AND reversal_date IS NULL AND reversed_at IS NULL)
        OR (reversal_kind = 'error' AND btrim(reversal_reason) <> '' AND length(reversal_reason) <= 500 AND reversal_date IS NULL
            AND reversed_at IS NOT NULL)
        OR (reversal_kind = 'returned' AND btrim(reversal_reason) <> '' AND length(reversal_reason) <= 500 AND reversal_date >= received_date
            AND reversed_at IS NOT NULL), false));

-- The full expense amount stays in amount; only a partial review holds a part, above zero and below the expense.
ALTER TABLE "app"."ledger_entries"
    ADD CONSTRAINT "ledger_entries_deductible_amount_check" CHECK (
        deductible_amount IS NULL OR (deductibility IS NOT DISTINCT FROM 'partial' AND deductible_amount > 0 AND deductible_amount < amount));

-- Guard, run as the writing role under its own RLS. It locks the pending payout, so concurrent receipts wait for each other, and refuses:
-- a receipt of something that is not a pending payout; a linked receipt entry of another account or type; active receipts above the
-- requested amount; any change to a receipt other than its received date (a linked one follows its entry) or its single reversal.
CREATE FUNCTION "app"."payout_settlement_guard"() RETURNS trigger
    LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
    requested numeric;
    pending_account uuid;
    pending_group text;
    received numeric;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.workspace_id <> OLD.workspace_id OR NEW.pending_entry_id <> OLD.pending_entry_id
            OR NEW.receipt_entry_id IS DISTINCT FROM OLD.receipt_entry_id OR NEW.amount <> OLD.amount
            OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.notes IS DISTINCT FROM OLD.notes OR NEW.created_at <> OLD.created_at THEN
            RAISE EXCEPTION 'a payout receipt keeps its request, entry, amount and notes' USING ERRCODE = '23514';
        END IF;
        IF OLD.reversal_kind IS NOT NULL AND (NEW.reversal_kind, NEW.reversal_reason, NEW.reversal_date, NEW.reversed_at, NEW.received_date)
            IS DISTINCT FROM (OLD.reversal_kind, OLD.reversal_reason, OLD.reversal_date, OLD.reversed_at, OLD.received_date) THEN
            RAISE EXCEPTION 'a payout receipt is reversed once' USING ERRCODE = '23514';
        END IF;
        IF NEW.received_date <> OLD.received_date AND NEW.receipt_entry_id IS NULL THEN
            RAISE EXCEPTION 'a payout receipt keeps its date; reverse it instead' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    SELECT amount, account_id, "group" INTO requested, pending_account, pending_group
        FROM app.ledger_entries WHERE workspace_id = NEW.workspace_id AND id = NEW.pending_entry_id FOR UPDATE;
    -- Not visible: the row level policy or the foreign key refuses the receipt with its own error.
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;
    IF pending_group <> 'pending' THEN
        RAISE EXCEPTION 'a payout receipt needs a pending payout' USING ERRCODE = '23514';
    END IF;
    IF NEW.receipt_entry_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM app.ledger_entries WHERE workspace_id = NEW.workspace_id AND id = NEW.receipt_entry_id AND "group" = 'payout'
            AND account_id = pending_account AND amount = NEW.amount) THEN
        RAISE EXCEPTION 'a linked receipt is a received payout of the same account and amount' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(sum(amount), 0) INTO received FROM app.payout_settlements
        WHERE workspace_id = NEW.workspace_id AND pending_entry_id = NEW.pending_entry_id AND reversal_kind IS NULL;
    IF NEW.reversal_kind IS NULL AND received + NEW.amount > requested THEN
        RAISE EXCEPTION 'payout receipts exceed the requested amount' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION "app"."payout_settlement_guard"() FROM PUBLIC;

CREATE TRIGGER "payout_settlements_guard" BEFORE INSERT OR UPDATE ON "app"."payout_settlements"
    FOR EACH ROW EXECUTE FUNCTION "app"."payout_settlement_guard"();

-- The app changes a receipt only by its received date or its reversal. Deletion stays only for the account's permanent deletion cascade.
REVOKE UPDATE ON "app"."payout_settlements" FROM tradeaxis_app;
GRANT UPDATE (received_date, reversal_kind, reversal_reason, reversal_date, reversed_at, updated_at) ON "app"."payout_settlements" TO tradeaxis_app;
