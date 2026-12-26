-- P2K.3: least-privilege grants, faster row level security, protected broker values, pinned function paths and indexes.
-- Forward only. No table or column is added, changed or removed and no row is read, rewritten or deleted. Every right taken away is one
-- the released app never uses, so the app before and after this migration works on it. docs/backend/security.md "Database permissions (P2K.3)".

-- 1. Column grants. An UPDATE names only values the app edits: never an id, a workspace, a parent, a source, a broker key or a creation time.
REVOKE UPDATE ON "app"."prop_firms", "app"."accounts", "app"."account_connections", "app"."account_snapshots", "app"."sync_runs", "app"."trades",
    "app"."strategies", "app"."strategy_accounts", "app"."strategy_images", "app"."journal_entries", "app"."journal_images",
    "app"."ledger_entries", "app"."goals", "app"."certificates", "app"."files", "app"."import_batches" FROM tradeaxis_app;

GRANT UPDATE (name, name_key, code, updated_at) ON "app"."prop_firms" TO tradeaxis_app;
-- Login and server stay correctable by the owner; a connected device stops at once when they no longer match its terminal.
GRANT UPDATE (prop_firm_id, provider_name, broker, code, label, type, status, size, login, server, server_key, opened_on, opening_balance,
    environment, stage, currency, archived_at, updated_at) ON "app"."accounts" TO tradeaxis_app;
GRANT UPDATE (method, status, last_success_at, cursor, broker_timezone, capture_consent_at, capture_enabled, capture_entry, capture_exit,
    capture_revoked_at, live_balance, live_credit, live_equity, live_floating_pl, live_free_margin, live_margin, live_margin_level,
    live_observed_at, live_positions_at, updated_at) ON "app"."account_connections" TO tradeaxis_app;
-- Execution values are here for the audited correction of a historical manual trade; the trigger below refuses them on a broker trade.
GRANT UPDATE (account_id, trading_day, opened_at, closed_at, source_timezone, symbol, direction, entry_price, exit_price, stop_loss,
    take_profit, lots, commission, swap, fees, recorded_net, corrected_net, initial_risk, planned_rr, planned_risk, planned_reward,
    original_risk, original_reward, strategy_id, voided_at, updated_at) ON "app"."trades" TO tradeaxis_app;
GRANT UPDATE (name, name_key, description, instruments, timeframe, rr, target, max_trades, risk, break_even, entry, exit, session,
    archived_at, updated_at) ON "app"."strategies" TO tradeaxis_app;
GRANT UPDATE (notes, lesson, improvements, updated_at) ON "app"."journal_entries" TO tradeaxis_app;
GRANT UPDATE (account_id, "group", kind, amount, currency, entry_date, status, description, reference, recurring, deductibility,
    deductible_amount, fx_rate_id, receipt_file_id, updated_at) ON "app"."ledger_entries" TO tradeaxis_app;
GRANT UPDATE (account_id, title, type, issued_on, notes, file_id, updated_at) ON "app"."certificates" TO tradeaxis_app;
GRANT UPDATE (status, byte_size, sha256, width, height, validated_at, upload_deadline, write_token_sha256, client_key, failure_reason,
    updated_at) ON "app"."files" TO tradeaxis_app;
GRANT UPDATE (counts, updated_at) ON "app"."import_batches" TO tradeaxis_app;

-- 2. Deletion. These rows go only with their account, trade or request: the foreign keys' cascade runs as the table owner and needs no
--    grant. The app cannot remove broker history, trades, receipts, journals, imports or synchronization records by themselves.
REVOKE DELETE ON "app"."account_connections", "app"."account_snapshots", "app"."sync_runs", "app"."trades", "app"."trade_deals",
    "app"."strategies", "app"."journal_entries", "app"."payout_settlements", "app"."goals", "app"."import_batches", "app"."import_rows",
    "app"."account_symbols", "app"."trade_captures" FROM tradeaxis_app;

-- 3. Broker values. A trade from an import or a synchronization keeps every value its broker reported. An empty stop, target or original
--    risk may be filled once. Corrections stay beside the source value (corrected_net), as before. A trade never changes its source.
CREATE FUNCTION "app"."trades_source_guard"() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF (NEW.external_key, NEW.import_batch_id, NEW.ticket) IS DISTINCT FROM (OLD.external_key, OLD.import_batch_id, OLD.ticket) THEN
        RAISE EXCEPTION 'a trade keeps its source' USING ERRCODE = '23514';
    END IF;
    IF OLD.external_key IS NULL AND OLD.import_batch_id IS NULL THEN
        RETURN NEW;
    END IF;
    IF (NEW.account_id, NEW.trading_day, NEW.opened_at, NEW.closed_at, NEW.source_timezone, NEW.symbol, NEW.direction, NEW.entry_price,
            NEW.exit_price, NEW.lots, NEW.pips, NEW.commission, NEW.swap, NEW.fees, NEW.recorded_net)
        IS DISTINCT FROM (OLD.account_id, OLD.trading_day, OLD.opened_at, OLD.closed_at, OLD.source_timezone, OLD.symbol, OLD.direction,
            OLD.entry_price, OLD.exit_price, OLD.lots, OLD.pips, OLD.commission, OLD.swap, OLD.fees, OLD.recorded_net)
        OR (OLD.stop_loss IS NOT NULL AND NEW.stop_loss IS DISTINCT FROM OLD.stop_loss)
        OR (OLD.take_profit IS NOT NULL AND NEW.take_profit IS DISTINCT FROM OLD.take_profit)
        OR (OLD.original_risk IS NOT NULL AND NEW.original_risk IS DISTINCT FROM OLD.original_risk)
        OR (OLD.original_reward IS NOT NULL AND NEW.original_reward IS DISTINCT FROM OLD.original_reward) THEN
        RAISE EXCEPTION 'a broker trade keeps its reported values; correct its net result beside them' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "app"."trades_source_guard"() FROM PUBLIC;
CREATE TRIGGER "trades_source_guard" BEFORE UPDATE ON "app"."trades" FOR EACH ROW EXECUTE FUNCTION "app"."trades_source_guard"();

-- 4. Functions resolve built-in names first and temporary objects last.
DO $$
DECLARE
    f regprocedure;
BEGIN
    FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('app', 'app_storage')
    LOOP
        EXECUTE format('ALTER FUNCTION %s SET search_path = pg_catalog, pg_temp', f);
    END LOOP;
END $$;

-- 5. Workspace policies. The same rule as before (a row of a workspace the signed-in user owns), looked up once per statement instead of
--    once per row. Without a user the list is empty and every policy denies.
DO $$
DECLARE
    p record;
    own constant text := 'workspace_id = ANY (ARRAY(SELECT w.id FROM app.workspaces w WHERE w.owner_id = (SELECT app.current_user_id())))';
BEGIN
    FOR p IN SELECT tablename, policyname, cmd FROM pg_policies WHERE schemaname = 'app' AND policyname LIKE 'workspace\_%' AND tablename <> 'audit_events'
    LOOP
        EXECUTE format('ALTER POLICY %I ON app.%I%s%s', p.policyname, p.tablename,
            CASE WHEN p.cmd <> 'INSERT' THEN ' USING (' || own || ')' ELSE '' END,
            CASE WHEN p.cmd IN ('INSERT', 'UPDATE') THEN ' WITH CHECK (' || own || ')' ELSE '' END);
    END LOOP;
    EXECUTE 'ALTER POLICY "workspace_select" ON app.audit_events USING (' || own || ')';
    -- 6. A history line names its writer. A 'system' line is one of the connector's own actions, so an edit by the user cannot be
    --    recorded as the system's.
    EXECUTE 'ALTER POLICY "workspace_insert" ON app.audit_events WITH CHECK (' || own || ' AND actor_id = (SELECT app.current_user_id())
        AND (actor_type = ''user'' OR (actor_type = ''system'' AND entity_type IN (''connector_device'', ''account'', ''trade_capture'')
            AND action IN (''connector.paired'', ''connector.expired'', ''connector.desktop_refused'', ''connector.desktop_claimed'',
                ''connector.code_redeemed'', ''connector.revoked_by_device'', ''connector.paused'', ''connector.resumed'',
                ''capture.unavailable'', ''capture.rejected'', ''capture.received''))))';
END $$;
-- No policy calls it any more.
REVOKE EXECUTE ON FUNCTION "app"."can_access_workspace"(uuid) FROM tradeaxis_app;

-- 7. Indexes (measured, docs/backend/implementation-plan.md "P2K.3"): the deals of one position (read with every synchronized trade) and the
--    newest balance operations of an account (live view).
-- CreateIndex
CREATE INDEX "trade_deals_account_id_position_ticket_idx" ON "app"."trade_deals"("account_id", "position_ticket");

-- CreateIndex
CREATE INDEX "trade_deals_account_id_type_executed_at_idx" ON "app"."trade_deals"("account_id", "type", "executed_at" DESC);
