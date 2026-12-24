-- P2J: automatic MT5 synchronization through a local, read-only reporting connector. Forward only and additive: four new tables, new
-- nullable columns (and one column with a constant default) on three tables, two lookup functions. No existing row is rewritten or
-- removed: existing trade deals all came from P2I files, so their new `source` default 'import' is true for every one of them.

-- AlterTable
ALTER TABLE "app"."account_snapshots" ADD COLUMN     "credit" DECIMAL(20,2),
ADD COLUMN     "floating_pl" DECIMAL(20,2);

-- AlterTable
ALTER TABLE "app"."trade_deals" ADD COLUMN     "reason" TEXT,
ADD COLUMN     "reward_money" DECIMAL(20,2),
ADD COLUMN     "risk_money" DECIMAL(20,2),
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'import',
ADD COLUMN     "stop_loss" DECIMAL(20,8),
ADD COLUMN     "take_profit" DECIMAL(20,8);

-- AlterTable
ALTER TABLE "app"."trades" ADD COLUMN     "original_reward" DECIMAL(20,2),
ADD COLUMN     "original_risk" DECIMAL(20,2);

-- CreateTable
CREATE TABLE "app"."connector_devices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'pairing',
    "pairing_code_hash" TEXT,
    "pairing_expires_at" TIMESTAMPTZ(6),
    "token_hash" TEXT,
    "mt5_login" TEXT,
    "mt5_server" TEXT,
    "mt5_server_key" TEXT,
    "mt5_company" TEXT,
    "mt5_currency" TEXT,
    "mt5_trade_mode" TEXT,
    "mt5_margin_mode" TEXT,
    "server_offset_minutes" INTEGER,
    "terminal_build" INTEGER,
    "terminal_connected" BOOLEAN,
    "last_seq" BIGINT NOT NULL DEFAULT 0,
    "last_batch_id" UUID,
    "last_seen_at" TIMESTAMPTZ(6),
    "last_success_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "backfill_done" BOOLEAN NOT NULL DEFAULT false,
    "sync_requested_at" TIMESTAMPTZ(6),
    "paired_at" TIMESTAMPTZ(6),
    "approved_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connector_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."open_positions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "volume" DECIMAL(18,8) NOT NULL,
    "open_price" DECIMAL(20,8) NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL,
    "raw_time" TEXT NOT NULL,
    "current_price" DECIMAL(20,8),
    "stop_loss" DECIMAL(20,8),
    "take_profit" DECIMAL(20,8),
    "profit" DECIMAL(20,2),
    "swap" DECIMAL(20,2),
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "open_positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."pending_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "volume" DECIMAL(18,8) NOT NULL,
    "price" DECIMAL(20,8) NOT NULL,
    "stop_limit" DECIMAL(20,8),
    "stop_loss" DECIMAL(20,8),
    "take_profit" DECIMAL(20,8),
    "state" TEXT NOT NULL,
    "placed_at" TIMESTAMPTZ(6) NOT NULL,
    "raw_time" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."trading_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "deal_ticket" TEXT,
    "position_ticket" TEXT,
    "reason" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trading_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "connector_devices_pairing_code_hash_key" ON "app"."connector_devices"("pairing_code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "connector_devices_token_hash_key" ON "app"."connector_devices"("token_hash");

-- CreateIndex
CREATE INDEX "connector_devices_workspace_id_account_id_idx" ON "app"."connector_devices"("workspace_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "connector_devices_workspace_id_id_key" ON "app"."connector_devices"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "open_positions_workspace_id_account_id_idx" ON "app"."open_positions"("workspace_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "open_positions_account_id_ticket_key" ON "app"."open_positions"("account_id", "ticket");

-- CreateIndex
CREATE INDEX "pending_orders_workspace_id_account_id_idx" ON "app"."pending_orders"("workspace_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pending_orders_account_id_ticket_key" ON "app"."pending_orders"("account_id", "ticket");

-- CreateIndex
CREATE INDEX "trading_events_workspace_id_account_id_occurred_at_idx" ON "app"."trading_events"("workspace_id", "account_id", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "trading_events_account_id_event_key_key" ON "app"."trading_events"("account_id", "event_key");

-- AddForeignKey
ALTER TABLE "app"."connector_devices" ADD CONSTRAINT "connector_devices_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."connector_devices" ADD CONSTRAINT "connector_devices_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."open_positions" ADD CONSTRAINT "open_positions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."open_positions" ADD CONSTRAINT "open_positions_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."pending_orders" ADD CONSTRAINT "pending_orders_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."pending_orders" ADD CONSTRAINT "pending_orders_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trading_events" ADD CONSTRAINT "trading_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trading_events" ADD CONSTRAINT "trading_events_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Closed sets and shapes. Hashes are SHA-256 hex; the secrets themselves are never stored.
ALTER TABLE "app"."connector_devices"
    ADD CONSTRAINT "connector_devices_status_check" CHECK (status IN ('pairing', 'pending', 'active', 'revoked')),
    ADD CONSTRAINT "connector_devices_hash_check" CHECK (
        COALESCE(pairing_code_hash ~ '^[0-9a-f]{64}$', true) AND COALESCE(token_hash ~ '^[0-9a-f]{64}$', true)),
    -- A pairing code exists only while pairing; a device token only after pairing; an active device has an approved account.
    ADD CONSTRAINT "connector_devices_state_check" CHECK (
        CASE status
            WHEN 'pairing' THEN pairing_code_hash IS NOT NULL AND pairing_expires_at IS NOT NULL AND token_hash IS NULL
            WHEN 'pending' THEN pairing_code_hash IS NULL AND token_hash IS NOT NULL AND mt5_login IS NOT NULL
            WHEN 'active' THEN pairing_code_hash IS NULL AND token_hash IS NOT NULL AND account_id IS NOT NULL AND approved_at IS NOT NULL
            WHEN 'revoked' THEN pairing_code_hash IS NULL AND revoked_at IS NOT NULL
            ELSE false
        END),
    ADD CONSTRAINT "connector_devices_mode_check" CHECK (
        COALESCE(mt5_trade_mode IN ('demo', 'contest', 'real'), true) AND COALESCE(mt5_margin_mode IN ('hedging', 'netting', 'exchange'), true)),
    ADD CONSTRAINT "connector_devices_currency_check" CHECK (COALESCE(mt5_currency ~ '^[A-Z]{3}$', true)),
    ADD CONSTRAINT "connector_devices_seq_check" CHECK (last_seq >= 0);

ALTER TABLE "app"."open_positions"
    ADD CONSTRAINT "open_positions_ticket_check" CHECK (ticket ~ '^[0-9]{1,20}$'),
    ADD CONSTRAINT "open_positions_direction_check" CHECK (direction IN ('Buy', 'Sell')),
    ADD CONSTRAINT "open_positions_volume_check" CHECK (volume > 0);

ALTER TABLE "app"."pending_orders"
    ADD CONSTRAINT "pending_orders_ticket_check" CHECK (ticket ~ '^[0-9]{1,20}$'),
    ADD CONSTRAINT "pending_orders_type_check" CHECK (type IN ('buy_limit', 'sell_limit', 'buy_stop', 'sell_stop', 'buy_stop_limit', 'sell_stop_limit')),
    ADD CONSTRAINT "pending_orders_state_check" CHECK (state IN ('started', 'placed', 'partial', 'request_add', 'request_modify', 'request_cancel')),
    ADD CONSTRAINT "pending_orders_volume_check" CHECK (volume > 0);

ALTER TABLE "app"."trading_events"
    ADD CONSTRAINT "trading_events_kind_check" CHECK (kind IN ('position_opened', 'tp_executed', 'sl_executed', 'stop_out', 'partial_close',
        'full_close', 'connection_lost', 'connection_restored', 'sync_stale', 'risk_limit_warning')),
    ADD CONSTRAINT "trading_events_key_check" CHECK (event_key <> '' AND char_length(event_key) <= 200);

ALTER TABLE "app"."trade_deals"
    ADD CONSTRAINT "trade_deals_source_check" CHECK (source IN ('import', 'sync')),
    ADD CONSTRAINT "trade_deals_reason_check" CHECK (COALESCE(reason IN ('client', 'mobile', 'web', 'expert', 'sl', 'tp', 'so', 'rollover',
        'vmargin', 'split', 'corporate_action'), true)),
    ADD CONSTRAINT "trade_deals_money_check" CHECK (COALESCE(risk_money > 0, true) AND COALESCE(reward_money > 0, true));

ALTER TABLE "app"."trades"
    ADD CONSTRAINT "trades_original_risk_check" CHECK (COALESCE(original_risk > 0, true) AND COALESCE(original_reward > 0, true));

-- Connector identity. The connector has no user session: the server hashes the presented secret and asks these functions whose device it
-- is. They return ids only, for an exact live hash, and nothing else. Every write that follows runs as that workspace's owner under the
-- ordinary row level security (src/server/connector-auth.ts), so a device can never reach another workspace.
CREATE FUNCTION "app"."connector_device"(token_hash text) RETURNS TABLE (owner_id uuid, workspace_id uuid, device_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $$ SELECT w.owner_id, d.workspace_id, d.id FROM app.connector_devices d JOIN app.workspaces w ON w.id = d.workspace_id
          WHERE $1 ~ '^[0-9a-f]{64}$' AND d.token_hash = $1 AND d.status IN ('pending', 'active') $$;

CREATE FUNCTION "app"."connector_pairing"(code_hash text) RETURNS TABLE (owner_id uuid, workspace_id uuid, device_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $$ SELECT w.owner_id, d.workspace_id, d.id FROM app.connector_devices d JOIN app.workspaces w ON w.id = d.workspace_id
          WHERE $1 ~ '^[0-9a-f]{64}$' AND d.pairing_code_hash = $1 AND d.status = 'pairing' AND d.pairing_expires_at > now() $$;

REVOKE ALL ON FUNCTION "app"."connector_device"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."connector_pairing"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."connector_device"(text) TO tradeaxis_app;
GRANT EXECUTE ON FUNCTION "app"."connector_pairing"(text) TO tradeaxis_app;

-- Grants. Neither ids, workspaces nor creation times can change. Events are append-only; account deletion removes them by cascade.
GRANT SELECT, INSERT, DELETE ON "app"."connector_devices" TO tradeaxis_app;
GRANT UPDATE (account_id, status, pairing_code_hash, pairing_expires_at, token_hash, mt5_login, mt5_server, mt5_server_key, mt5_company,
    mt5_currency, mt5_trade_mode, mt5_margin_mode, server_offset_minutes, terminal_build, terminal_connected, last_seq, last_batch_id,
    last_seen_at, last_success_at, last_error, backfill_done, sync_requested_at, paired_at, approved_at, revoked_at, updated_at)
    ON "app"."connector_devices" TO tradeaxis_app;
GRANT SELECT, INSERT, DELETE ON "app"."open_positions", "app"."pending_orders" TO tradeaxis_app;
GRANT UPDATE (symbol, direction, volume, open_price, opened_at, raw_time, current_price, stop_loss, take_profit, profit, swap, observed_at, updated_at)
    ON "app"."open_positions" TO tradeaxis_app;
GRANT UPDATE (symbol, type, volume, price, stop_limit, stop_loss, take_profit, state, placed_at, raw_time, expires_at, observed_at, updated_at)
    ON "app"."pending_orders" TO tradeaxis_app;
GRANT SELECT, INSERT ON "app"."trading_events" TO tradeaxis_app;

-- Row level security, as on every workspace table.
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['connector_devices', 'open_positions', 'pending_orders']
    LOOP
        EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY "workspace_select" ON app.%I FOR SELECT TO tradeaxis_app USING (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_insert" ON app.%I FOR INSERT TO tradeaxis_app WITH CHECK (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_update" ON app.%I FOR UPDATE TO tradeaxis_app USING (app.can_access_workspace(workspace_id)) WITH CHECK (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_delete" ON app.%I FOR DELETE TO tradeaxis_app USING (app.can_access_workspace(workspace_id))', t);
    END LOOP;
END $$;

ALTER TABLE "app"."trading_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "workspace_select" ON "app"."trading_events" FOR SELECT TO tradeaxis_app USING (app.can_access_workspace(workspace_id));
CREATE POLICY "workspace_insert" ON "app"."trading_events" FOR INSERT TO tradeaxis_app WITH CHECK (app.can_access_workspace(workspace_id));
