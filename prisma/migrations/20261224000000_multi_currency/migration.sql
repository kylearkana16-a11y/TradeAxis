-- P2G-R: historical multi-currency conversion. Forward only and additive: one new table, two new columns, one widened check, one guard.
-- No row is rewritten or removed. Existing workspaces keep USD as their reporting currency; existing accounts become USD, which every
-- account amount already was (the schema comment and the ledger check said so). No exchange rate is created or backfilled: a record in
-- another currency stays unconverted until the owner enters the rate of its day.

-- The reporting currency of a workspace (base_currency) may now be any supported ISO 4217 code. USD stays the default.
ALTER TABLE "app"."workspaces" DROP CONSTRAINT "workspaces_base_currency_check";
ALTER TABLE "app"."workspaces" ADD CONSTRAINT "workspaces_base_currency_check"
    CHECK (base_currency IN ('USD', 'PHP', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'SGD', 'CHF', 'NZD'));

-- Denomination of a trading account: its trades, risk, size and balances are in this currency. A constant default is stored in the
-- catalog only, so existing rows are not rewritten.
ALTER TABLE "app"."accounts" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE "app"."accounts" ADD CONSTRAINT "accounts_currency_check"
    CHECK (currency IN ('USD', 'PHP', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'SGD', 'CHF', 'NZD'));

-- CreateTable
CREATE TABLE "app"."exchange_rates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "base_currency" TEXT NOT NULL,
    "quote_currency" TEXT NOT NULL,
    "rate_date" DATE NOT NULL,
    "rate" DECIMAL(20,10) NOT NULL,
    "source" TEXT NOT NULL,
    "reference" TEXT,
    "supersedes_id" UUID,
    "correction_reason" TEXT,
    "superseded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "app"."ledger_entries" ADD COLUMN "fx_rate_id" UUID;

-- CreateIndex
CREATE INDEX "exchange_rates_workspace_id_base_currency_quote_currency_ra_idx" ON "app"."exchange_rates"("workspace_id", "base_currency", "quote_currency", "rate_date");
CREATE UNIQUE INDEX "exchange_rates_workspace_id_id_key" ON "app"."exchange_rates"("workspace_id", "id");
CREATE UNIQUE INDEX "exchange_rates_workspace_id_supersedes_id_key" ON "app"."exchange_rates"("workspace_id", "supersedes_id");
CREATE INDEX "ledger_entries_fx_rate_id_idx" ON "app"."ledger_entries"("fx_rate_id");

-- AddForeignKey
ALTER TABLE "app"."exchange_rates" ADD CONSTRAINT "exchange_rates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "app"."exchange_rates" ADD CONSTRAINT "exchange_rates_workspace_id_supersedes_id_fkey" FOREIGN KEY ("workspace_id", "supersedes_id") REFERENCES "app"."exchange_rates"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "app"."ledger_entries" ADD CONSTRAINT "ledger_entries_workspace_id_fx_rate_id_fkey" FOREIGN KEY ("workspace_id", "fx_rate_id") REFERENCES "app"."exchange_rates"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Quote convention: 1 unit of base_currency = rate units of quote_currency. A rate is positive, between two different supported
-- currencies, with a named source. A correction names the rate it replaces and why; an original rate has neither.
ALTER TABLE "app"."exchange_rates"
    ADD CONSTRAINT "exchange_rates_currency_check" CHECK (
        base_currency IN ('USD', 'PHP', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'SGD', 'CHF', 'NZD')
        AND quote_currency IN ('USD', 'PHP', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'SGD', 'CHF', 'NZD')
        AND base_currency <> quote_currency),
    ADD CONSTRAINT "exchange_rates_rate_check" CHECK (rate > 0),
    ADD CONSTRAINT "exchange_rates_text_check" CHECK (
        btrim(source) <> '' AND length(source) <= 120 AND COALESCE(length(reference) <= 160, true)),
    ADD CONSTRAINT "exchange_rates_correction_check" CHECK (COALESCE(
        (supersedes_id IS NULL AND correction_reason IS NULL)
        OR (supersedes_id IS NOT NULL AND btrim(correction_reason) <> '' AND length(correction_reason) <= 500), false));

-- Guard, run as the writing role under its own RLS. A rate row never changes: the only update marks it superseded, once. At most one
-- active rate per currency pair and day, in either direction, so the rate of a day is never ambiguous (an inverse is derived, never
-- entered twice). A correction replaces a superseded rate of the same pair and day. Same-pair writes wait on one lock.
CREATE FUNCTION "app"."exchange_rate_guard"() RETURNS trigger
    LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF (NEW.id, NEW.workspace_id, NEW.base_currency, NEW.quote_currency, NEW.rate_date, NEW.rate, NEW.source, NEW.reference,
            NEW.supersedes_id, NEW.correction_reason, NEW.created_at)
            IS DISTINCT FROM (OLD.id, OLD.workspace_id, OLD.base_currency, OLD.quote_currency, OLD.rate_date, OLD.rate, OLD.source,
            OLD.reference, OLD.supersedes_id, OLD.correction_reason, OLD.created_at)
            OR OLD.superseded_at IS NOT NULL OR NEW.superseded_at IS NULL THEN
            RAISE EXCEPTION 'an exchange rate is never changed; correct it with a new revision' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text || LEAST(NEW.base_currency, NEW.quote_currency)
        || GREATEST(NEW.base_currency, NEW.quote_currency) || NEW.rate_date::text, 0));
    IF NEW.superseded_at IS NOT NULL THEN
        RAISE EXCEPTION 'a new exchange rate is active' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM app.exchange_rates WHERE workspace_id = NEW.workspace_id AND rate_date = NEW.rate_date
        AND superseded_at IS NULL AND ((base_currency = NEW.base_currency AND quote_currency = NEW.quote_currency)
            OR (base_currency = NEW.quote_currency AND quote_currency = NEW.base_currency))) THEN
        RAISE EXCEPTION 'an exchange rate for this currency pair and day exists; correct it instead' USING ERRCODE = '23505';
    END IF;
    IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.exchange_rates WHERE workspace_id = NEW.workspace_id
        AND id = NEW.supersedes_id AND base_currency = NEW.base_currency AND quote_currency = NEW.quote_currency
        AND rate_date = NEW.rate_date AND superseded_at IS NOT NULL) THEN
        RAISE EXCEPTION 'a correction replaces a superseded rate of the same currency pair and day' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION "app"."exchange_rate_guard"() FROM PUBLIC;

CREATE TRIGGER "exchange_rates_guard" BEFORE INSERT OR UPDATE ON "app"."exchange_rates"
    FOR EACH ROW EXECUTE FUNCTION "app"."exchange_rate_guard"();

-- The app reads and adds rates and marks one superseded. It never deletes one: a rate stays as evidence of every conversion made with it.
GRANT SELECT, INSERT ON "app"."exchange_rates" TO tradeaxis_app;
GRANT UPDATE (superseded_at) ON "app"."exchange_rates" TO tradeaxis_app;

ALTER TABLE "app"."exchange_rates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "workspace_select" ON "app"."exchange_rates" FOR SELECT TO tradeaxis_app USING (app.can_access_workspace(workspace_id));
CREATE POLICY "workspace_insert" ON "app"."exchange_rates" FOR INSERT TO tradeaxis_app WITH CHECK (app.can_access_workspace(workspace_id));
CREATE POLICY "workspace_update" ON "app"."exchange_rates" FOR UPDATE TO tradeaxis_app
    USING (app.can_access_workspace(workspace_id)) WITH CHECK (app.can_access_workspace(workspace_id));
