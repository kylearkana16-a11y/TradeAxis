-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "app";

-- CreateTable
CREATE TABLE "app"."user_profiles" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "display_name" TEXT NOT NULL DEFAULT '',
    "bio" TEXT NOT NULL DEFAULT '',
    "country" TEXT NOT NULL DEFAULT '',
    "style" TEXT NOT NULL DEFAULT '',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Manila',
    "photo_file_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."workspaces" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "base_currency" TEXT NOT NULL DEFAULT 'USD',
    "reporting_timezone" TEXT NOT NULL DEFAULT 'Asia/Manila',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "is_test" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."prop_firms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prop_firms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "prop_firm_id" UUID,
    "provider_name" TEXT NOT NULL,
    "broker" TEXT NOT NULL DEFAULT '',
    "label" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "size" DECIMAL(20,2),
    "login" TEXT NOT NULL,
    "server" TEXT NOT NULL,
    "server_key" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'MT5',
    "opened_on" DATE,
    "opening_balance" DECIMAL(20,2),
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."account_connections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'never',
    "broker_timezone" TEXT,
    "last_success_at" TIMESTAMPTZ(6),
    "cursor" TEXT,
    "ingest_token_hash" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."account_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "balance" DECIMAL(20,2) NOT NULL,
    "equity" DECIMAL(20,2),
    "margin" DECIMAL(20,2),
    "free_margin" DECIMAL(20,2),
    "margin_level" DECIMAL(20,2),
    "source" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."sync_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6),
    "status" TEXT NOT NULL,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "error_code" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."trades" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "external_key" TEXT,
    "ticket" TEXT,
    "trading_day" DATE NOT NULL,
    "opened_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "source_timezone" TEXT,
    "symbol" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "entry_price" DECIMAL(20,8),
    "exit_price" DECIMAL(20,8),
    "stop_loss" DECIMAL(20,8),
    "take_profit" DECIMAL(20,8),
    "lots" DECIMAL(18,8),
    "pips" DECIMAL(20,8),
    "commission" DECIMAL(20,2),
    "swap" DECIMAL(20,2),
    "fees" DECIMAL(20,2),
    "recorded_net" DECIMAL(20,2) NOT NULL,
    "corrected_net" DECIMAL(20,2),
    "initial_risk" DECIMAL(20,2),
    "planned_rr" DECIMAL(6,2),
    "planned_risk" DECIMAL(20,2),
    "planned_reward" DECIMAL(20,2),
    "strategy_id" UUID,
    "import_batch_id" UUID,
    "voided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."trade_deals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "deal_ticket" TEXT NOT NULL,
    "order_ticket" TEXT,
    "position_ticket" TEXT,
    "type" TEXT NOT NULL,
    "entry" TEXT,
    "executed_at" TIMESTAMPTZ(6) NOT NULL,
    "symbol" TEXT,
    "volume" DECIMAL(18,8),
    "price" DECIMAL(20,8),
    "profit" DECIMAL(20,8) NOT NULL,
    "commission" DECIMAL(20,8) NOT NULL,
    "swap" DECIMAL(20,8) NOT NULL,
    "fee" DECIMAL(20,8) NOT NULL,
    "raw_time" TEXT NOT NULL,
    "trade_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trade_deals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."strategies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "instruments" TEXT NOT NULL DEFAULT '',
    "timeframe" TEXT NOT NULL DEFAULT '',
    "rr" TEXT NOT NULL DEFAULT '',
    "target" TEXT NOT NULL DEFAULT 'Custom',
    "max_trades" TEXT NOT NULL DEFAULT '',
    "risk" TEXT NOT NULL DEFAULT '',
    "break_even" TEXT NOT NULL DEFAULT '',
    "entry" TEXT NOT NULL DEFAULT '',
    "exit" TEXT NOT NULL DEFAULT '',
    "session" TEXT NOT NULL DEFAULT '',
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "strategies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."strategy_accounts" (
    "workspace_id" UUID NOT NULL,
    "strategy_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "strategy_accounts_pkey" PRIMARY KEY ("strategy_id","account_id")
);

-- CreateTable
CREATE TABLE "app"."strategy_images" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "strategy_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "strategy_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."journal_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "trade_id" UUID NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "lesson" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."journal_images" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "trade_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."ledger_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID,
    "group" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "entry_date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "description" TEXT,
    "reference" TEXT,
    "recurring" TEXT,
    "deductibility" TEXT,
    "receipt_file_id" UUID,
    "source" TEXT NOT NULL,
    "external_key" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."payout_settlements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "pending_entry_id" UUID NOT NULL,
    "received_date" DATE NOT NULL,
    "receipt_entry_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."goals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL,
    "account_id" UUID,
    "strategy_id" UUID,
    "target" DECIMAL(20,2) NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "loss_basis" TEXT,
    "firm_rule" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."certificates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "file_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "bucket" TEXT NOT NULL DEFAULT 'workspace-files',
    "object_key" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "sha256" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."import_batches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "mapping" JSONB NOT NULL DEFAULT '{}',
    "source_timezone" TEXT,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'review',
    "confirmed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."import_rows" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "line" INTEGER NOT NULL,
    "raw" JSONB NOT NULL,
    "outcome" TEXT NOT NULL,
    "message" TEXT,
    "trade_id" UUID,
    "ledger_entry_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_rows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "actor_id" UUID,
    "actor_type" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "changes" JSONB NOT NULL DEFAULT '{}',
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_profiles_photo_file_id_key" ON "app"."user_profiles"("photo_file_id");

-- CreateIndex
CREATE INDEX "workspaces_owner_id_idx" ON "app"."workspaces"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "prop_firms_workspace_id_id_key" ON "app"."prop_firms"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "prop_firms_workspace_id_name_key_key" ON "app"."prop_firms"("workspace_id", "name_key");

-- CreateIndex
CREATE INDEX "accounts_workspace_id_prop_firm_id_idx" ON "app"."accounts"("workspace_id", "prop_firm_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_workspace_id_id_key" ON "app"."accounts"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_workspace_id_server_key_login_key" ON "app"."accounts"("workspace_id", "server_key", "login");

-- CreateIndex
CREATE UNIQUE INDEX "account_connections_workspace_id_id_key" ON "app"."account_connections"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "account_connections_workspace_id_account_id_key" ON "app"."account_connections"("workspace_id", "account_id");

-- CreateIndex
CREATE INDEX "account_snapshots_workspace_id_idx" ON "app"."account_snapshots"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_snapshots_account_id_observed_at_source_key" ON "app"."account_snapshots"("account_id", "observed_at" DESC, "source");

-- CreateIndex
CREATE INDEX "sync_runs_workspace_id_connection_id_idx" ON "app"."sync_runs"("workspace_id", "connection_id");

-- CreateIndex
CREATE INDEX "trades_workspace_id_trading_day_idx" ON "app"."trades"("workspace_id", "trading_day");

-- CreateIndex
CREATE INDEX "trades_account_id_trading_day_idx" ON "app"."trades"("account_id", "trading_day");

-- CreateIndex
CREATE INDEX "trades_strategy_id_idx" ON "app"."trades"("strategy_id");

-- CreateIndex
CREATE INDEX "trades_import_batch_id_idx" ON "app"."trades"("import_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "trades_workspace_id_id_key" ON "app"."trades"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "trades_account_id_external_key_key" ON "app"."trades"("account_id", "external_key");

-- CreateIndex
CREATE INDEX "trade_deals_workspace_id_idx" ON "app"."trade_deals"("workspace_id");

-- CreateIndex
CREATE INDEX "trade_deals_trade_id_idx" ON "app"."trade_deals"("trade_id");

-- CreateIndex
CREATE UNIQUE INDEX "trade_deals_account_id_deal_ticket_key" ON "app"."trade_deals"("account_id", "deal_ticket");

-- CreateIndex
CREATE UNIQUE INDEX "strategies_workspace_id_id_key" ON "app"."strategies"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "strategies_workspace_id_name_key_key" ON "app"."strategies"("workspace_id", "name_key");

-- CreateIndex
CREATE INDEX "strategy_accounts_workspace_id_account_id_idx" ON "app"."strategy_accounts"("workspace_id", "account_id");

-- CreateIndex
CREATE INDEX "strategy_images_workspace_id_strategy_id_idx" ON "app"."strategy_images"("workspace_id", "strategy_id");

-- CreateIndex
CREATE UNIQUE INDEX "strategy_images_workspace_id_file_id_key" ON "app"."strategy_images"("workspace_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_workspace_id_trade_id_key" ON "app"."journal_entries"("workspace_id", "trade_id");

-- CreateIndex
CREATE INDEX "journal_images_workspace_id_trade_id_idx" ON "app"."journal_images"("workspace_id", "trade_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_images_workspace_id_file_id_key" ON "app"."journal_images"("workspace_id", "file_id");

-- CreateIndex
CREATE INDEX "ledger_entries_workspace_id_entry_date_idx" ON "app"."ledger_entries"("workspace_id", "entry_date");

-- CreateIndex
CREATE INDEX "ledger_entries_account_id_entry_date_idx" ON "app"."ledger_entries"("account_id", "entry_date");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_workspace_id_id_key" ON "app"."ledger_entries"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_account_id_external_key_key" ON "app"."ledger_entries"("account_id", "external_key");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_workspace_id_receipt_file_id_key" ON "app"."ledger_entries"("workspace_id", "receipt_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_settlements_workspace_id_pending_entry_id_key" ON "app"."payout_settlements"("workspace_id", "pending_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_settlements_workspace_id_receipt_entry_id_key" ON "app"."payout_settlements"("workspace_id", "receipt_entry_id");

-- CreateIndex
CREATE INDEX "goals_workspace_id_account_id_idx" ON "app"."goals"("workspace_id", "account_id");

-- CreateIndex
CREATE INDEX "goals_workspace_id_strategy_id_idx" ON "app"."goals"("workspace_id", "strategy_id");

-- CreateIndex
CREATE INDEX "certificates_workspace_id_account_id_idx" ON "app"."certificates"("workspace_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_workspace_id_file_id_key" ON "app"."certificates"("workspace_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "files_workspace_id_id_key" ON "app"."files"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "files_bucket_object_key_key" ON "app"."files"("bucket", "object_key");

-- CreateIndex
CREATE INDEX "import_batches_account_id_file_sha256_idx" ON "app"."import_batches"("account_id", "file_sha256");

-- CreateIndex
CREATE UNIQUE INDEX "import_batches_workspace_id_id_key" ON "app"."import_batches"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "import_rows_workspace_id_idx" ON "app"."import_rows"("workspace_id");

-- CreateIndex
CREATE INDEX "import_rows_trade_id_idx" ON "app"."import_rows"("trade_id");

-- CreateIndex
CREATE INDEX "import_rows_ledger_entry_id_idx" ON "app"."import_rows"("ledger_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_rows_batch_id_line_key" ON "app"."import_rows"("batch_id", "line");

-- CreateIndex
CREATE INDEX "audit_events_workspace_id_created_at_idx" ON "app"."audit_events"("workspace_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "app"."user_profiles" ADD CONSTRAINT "user_profiles_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "app"."files"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."workspaces" ADD CONSTRAINT "workspaces_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "app"."user_profiles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."prop_firms" ADD CONSTRAINT "prop_firms_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."accounts" ADD CONSTRAINT "accounts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."accounts" ADD CONSTRAINT "accounts_workspace_id_prop_firm_id_fkey" FOREIGN KEY ("workspace_id", "prop_firm_id") REFERENCES "app"."prop_firms"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."account_connections" ADD CONSTRAINT "account_connections_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."account_connections" ADD CONSTRAINT "account_connections_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."account_snapshots" ADD CONSTRAINT "account_snapshots_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."account_snapshots" ADD CONSTRAINT "account_snapshots_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."sync_runs" ADD CONSTRAINT "sync_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."sync_runs" ADD CONSTRAINT "sync_runs_workspace_id_connection_id_fkey" FOREIGN KEY ("workspace_id", "connection_id") REFERENCES "app"."account_connections"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trades" ADD CONSTRAINT "trades_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trades" ADD CONSTRAINT "trades_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trades" ADD CONSTRAINT "trades_workspace_id_strategy_id_fkey" FOREIGN KEY ("workspace_id", "strategy_id") REFERENCES "app"."strategies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trades" ADD CONSTRAINT "trades_workspace_id_import_batch_id_fkey" FOREIGN KEY ("workspace_id", "import_batch_id") REFERENCES "app"."import_batches"("workspace_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "app"."trade_deals" ADD CONSTRAINT "trade_deals_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trade_deals" ADD CONSTRAINT "trade_deals_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trade_deals" ADD CONSTRAINT "trade_deals_workspace_id_trade_id_fkey" FOREIGN KEY ("workspace_id", "trade_id") REFERENCES "app"."trades"("workspace_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "app"."strategies" ADD CONSTRAINT "strategies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."strategy_accounts" ADD CONSTRAINT "strategy_accounts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."strategy_accounts" ADD CONSTRAINT "strategy_accounts_workspace_id_strategy_id_fkey" FOREIGN KEY ("workspace_id", "strategy_id") REFERENCES "app"."strategies"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."strategy_accounts" ADD CONSTRAINT "strategy_accounts_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."strategy_images" ADD CONSTRAINT "strategy_images_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."strategy_images" ADD CONSTRAINT "strategy_images_workspace_id_strategy_id_fkey" FOREIGN KEY ("workspace_id", "strategy_id") REFERENCES "app"."strategies"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."strategy_images" ADD CONSTRAINT "strategy_images_workspace_id_file_id_fkey" FOREIGN KEY ("workspace_id", "file_id") REFERENCES "app"."files"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."journal_entries" ADD CONSTRAINT "journal_entries_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."journal_entries" ADD CONSTRAINT "journal_entries_workspace_id_trade_id_fkey" FOREIGN KEY ("workspace_id", "trade_id") REFERENCES "app"."trades"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."journal_images" ADD CONSTRAINT "journal_images_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."journal_images" ADD CONSTRAINT "journal_images_workspace_id_trade_id_fkey" FOREIGN KEY ("workspace_id", "trade_id") REFERENCES "app"."trades"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."journal_images" ADD CONSTRAINT "journal_images_workspace_id_file_id_fkey" FOREIGN KEY ("workspace_id", "file_id") REFERENCES "app"."files"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."ledger_entries" ADD CONSTRAINT "ledger_entries_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."ledger_entries" ADD CONSTRAINT "ledger_entries_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "app"."ledger_entries" ADD CONSTRAINT "ledger_entries_workspace_id_receipt_file_id_fkey" FOREIGN KEY ("workspace_id", "receipt_file_id") REFERENCES "app"."files"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."payout_settlements" ADD CONSTRAINT "payout_settlements_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."payout_settlements" ADD CONSTRAINT "payout_settlements_workspace_id_pending_entry_id_fkey" FOREIGN KEY ("workspace_id", "pending_entry_id") REFERENCES "app"."ledger_entries"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."payout_settlements" ADD CONSTRAINT "payout_settlements_workspace_id_receipt_entry_id_fkey" FOREIGN KEY ("workspace_id", "receipt_entry_id") REFERENCES "app"."ledger_entries"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."goals" ADD CONSTRAINT "goals_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."goals" ADD CONSTRAINT "goals_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."goals" ADD CONSTRAINT "goals_workspace_id_strategy_id_fkey" FOREIGN KEY ("workspace_id", "strategy_id") REFERENCES "app"."strategies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."certificates" ADD CONSTRAINT "certificates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."certificates" ADD CONSTRAINT "certificates_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."certificates" ADD CONSTRAINT "certificates_workspace_id_file_id_fkey" FOREIGN KEY ("workspace_id", "file_id") REFERENCES "app"."files"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."files" ADD CONSTRAINT "files_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."import_batches" ADD CONSTRAINT "import_batches_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."import_batches" ADD CONSTRAINT "import_batches_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."import_rows" ADD CONSTRAINT "import_rows_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."import_rows" ADD CONSTRAINT "import_rows_workspace_id_batch_id_fkey" FOREIGN KEY ("workspace_id", "batch_id") REFERENCES "app"."import_batches"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."import_rows" ADD CONSTRAINT "import_rows_workspace_id_trade_id_fkey" FOREIGN KEY ("workspace_id", "trade_id") REFERENCES "app"."trades"("workspace_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "app"."import_rows" ADD CONSTRAINT "import_rows_workspace_id_ledger_entry_id_fkey" FOREIGN KEY ("workspace_id", "ledger_entry_id") REFERENCES "app"."ledger_entries"("workspace_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "app"."audit_events" ADD CONSTRAINT "audit_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ---------------------------------------------------------------------------
-- Everything below is written by hand, because Prisma cannot express it.
-- The deferred keys above link two records of one account. They are checked at
-- commit, so an account deletion may cascade to both in any order.
-- ---------------------------------------------------------------------------

-- Checks. The value lists equal src/lib/domain/types.ts.

ALTER TABLE "app"."workspaces"
    ADD CONSTRAINT "workspaces_base_currency_check" CHECK (base_currency = 'USD'),
    ADD CONSTRAINT "workspaces_reporting_timezone_check" CHECK (reporting_timezone = 'Asia/Manila'),
    ADD CONSTRAINT "workspaces_revision_check" CHECK (revision >= 0);

ALTER TABLE "app"."prop_firms"
    ADD CONSTRAINT "prop_firms_name_key_check" CHECK (name_key <> '' AND name_key = lower(name_key));

ALTER TABLE "app"."accounts"
    ADD CONSTRAINT "accounts_type_check" CHECK (type IN ('Prop Funded', 'Prop Evaluation', 'Personal Live')),
    ADD CONSTRAINT "accounts_status_check" CHECK (status IN ('Active', 'Breached', 'Created')),
    ADD CONSTRAINT "accounts_platform_check" CHECK (platform = 'MT5'),
    ADD CONSTRAINT "accounts_size_check" CHECK (CASE WHEN type = 'Personal Live' THEN size IS NULL ELSE size IS NOT NULL AND size > 0 END),
    ADD CONSTRAINT "accounts_prop_firm_check" CHECK (type <> 'Personal Live' OR prop_firm_id IS NULL),
    ADD CONSTRAINT "accounts_key_check" CHECK (login <> '' AND server_key <> '' AND server_key = lower(server_key));

ALTER TABLE "app"."account_connections"
    ADD CONSTRAINT "account_connections_method_check" CHECK (method IN ('manual', 'file', 'agent')),
    ADD CONSTRAINT "account_connections_status_check" CHECK (status IN ('never', 'current', 'delayed', 'error', 'revoked'));

ALTER TABLE "app"."account_snapshots"
    ADD CONSTRAINT "account_snapshots_source_check" CHECK (source IN ('manual', 'import', 'sync'));

ALTER TABLE "app"."sync_runs"
    ADD CONSTRAINT "sync_runs_status_check" CHECK (status IN ('running', 'succeeded', 'failed')),
    ADD CONSTRAINT "sync_runs_time_check" CHECK (finished_at >= started_at);

ALTER TABLE "app"."trades"
    ADD CONSTRAINT "trades_direction_check" CHECK (direction IN ('Buy', 'Sell')),
    ADD CONSTRAINT "trades_time_check" CHECK (closed_at >= opened_at),
    ADD CONSTRAINT "trades_lots_check" CHECK (lots > 0),
    ADD CONSTRAINT "trades_risk_check" CHECK (initial_risk > 0 AND planned_rr > 0 AND planned_risk > 0 AND planned_reward > 0),
    -- Upper case, as the CSV review compares tickets. An imported trade needs a key, or a repeated import would add it twice.
    ADD CONSTRAINT "trades_external_key_check" CHECK (external_key <> '' AND external_key = upper(external_key)),
    ADD CONSTRAINT "trades_import_key_check" CHECK (import_batch_id IS NULL OR external_key IS NOT NULL);

ALTER TABLE "app"."trade_deals"
    ADD CONSTRAINT "trade_deals_ticket_check" CHECK (deal_ticket <> '');

ALTER TABLE "app"."strategies"
    ADD CONSTRAINT "strategies_name_check" CHECK (char_length(name) BETWEEN 1 AND 70),
    ADD CONSTRAINT "strategies_name_key_check" CHECK (name_key <> '' AND name_key = lower(name_key) AND name_key <> 'unassigned');

ALTER TABLE "app"."strategy_images"
    ADD CONSTRAINT "strategy_images_position_check" CHECK (position BETWEEN 0 AND 3);

ALTER TABLE "app"."journal_images"
    ADD CONSTRAINT "journal_images_position_check" CHECK (position BETWEEN 0 AND 7),
    ADD CONSTRAINT "journal_images_category_check" CHECK (category IN ('Trade chart', 'Entry', 'Exit', 'Analysis', 'Other'));

ALTER TABLE "app"."ledger_entries"
    ADD CONSTRAINT "ledger_entries_amount_check" CHECK (amount > 0),
    ADD CONSTRAINT "ledger_entries_status_check" CHECK (
        CASE "group"
            WHEN 'expense' THEN status = 'Paid'
            WHEN 'liveExpense' THEN status = 'Paid'
            WHEN 'overhead' THEN status = 'Paid'
            WHEN 'overheadRefund' THEN status = 'Received'
            WHEN 'payable' THEN status = 'Unpaid'
            WHEN 'payout' THEN status = 'Received'
            WHEN 'refund' THEN status = 'Received'
            WHEN 'pending' THEN status = 'Pending'
            WHEN 'transfer' THEN status = 'Settled'
            ELSE false
        END),
    -- Account records need their account and are USD. General records may stand alone and keep their currency.
    ADD CONSTRAINT "ledger_entries_account_check" CHECK (
        "group" IN ('overhead', 'overheadRefund', 'payable') OR (account_id IS NOT NULL AND currency = 'USD')),
    ADD CONSTRAINT "ledger_entries_currency_check" CHECK (currency ~ '^[A-Z]{3}$'),
    ADD CONSTRAINT "ledger_entries_kind_check" CHECK (kind <> '' AND ("group" <> 'transfer' OR kind IN ('Deposit', 'Withdrawal'))),
    ADD CONSTRAINT "ledger_entries_recurring_check" CHECK (recurring IN ('month', 'quarter', 'year')),
    ADD CONSTRAINT "ledger_entries_deductibility_check" CHECK (deductibility IN ('unreviewed', 'potential', 'partial', 'non')),
    ADD CONSTRAINT "ledger_entries_source_check" CHECK (source IN ('manual', 'import', 'sync')),
    ADD CONSTRAINT "ledger_entries_import_key_check" CHECK (source = 'manual' OR external_key IS NOT NULL);

ALTER TABLE "app"."payout_settlements"
    ADD CONSTRAINT "payout_settlements_entries_check" CHECK (pending_entry_id <> receipt_entry_id);

ALTER TABLE "app"."goals"
    ADD CONSTRAINT "goals_kind_check" CHECK (kind IN ('profit', 'gain', 'payout', 'minDays', 'targetR', 'adherence', 'journal',
        'maxDailyLoss', 'maxLoss', 'maxTradesPerDay', 'maxRisk')),
    ADD CONSTRAINT "goals_scope_check" CHECK (
        CASE scope_type
            WHEN 'all' THEN account_id IS NULL AND strategy_id IS NULL
            WHEN 'account' THEN account_id IS NOT NULL AND strategy_id IS NULL
            WHEN 'strategy' THEN account_id IS NULL AND strategy_id IS NOT NULL
            ELSE false
        END),
    ADD CONSTRAINT "goals_target_check" CHECK (target > 0),
    ADD CONSTRAINT "goals_period_check" CHECK (to_date >= from_date),
    ADD CONSTRAINT "goals_loss_basis_check" CHECK (
        CASE WHEN kind = 'maxLoss' THEN loss_basis IS NOT NULL AND loss_basis IN ('start', 'peak') ELSE loss_basis IS NULL END),
    ADD CONSTRAINT "goals_firm_rule_check" CHECK (NOT firm_rule OR account_id IS NOT NULL);

ALTER TABLE "app"."files"
    ADD CONSTRAINT "files_purpose_check" CHECK (purpose IN ('journal', 'strategy', 'certificate', 'receipt', 'profile')),
    ADD CONSTRAINT "files_status_check" CHECK (status IN ('pending', 'ready', 'deleting')),
    -- The first folder of the key decides who may open the object, so it must name the row's own workspace.
    ADD CONSTRAINT "files_object_key_check" CHECK (object_key = workspace_id::text || '/' || purpose || '/' || id::text),
    ADD CONSTRAINT "files_mime_check" CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')
        OR (mime = 'application/pdf' AND purpose IN ('certificate', 'receipt'))),
    ADD CONSTRAINT "files_size_check" CHECK (byte_size BETWEEN 1 AND 3 * 1024 * 1024),
    ADD CONSTRAINT "files_sha256_check" CHECK (sha256 ~ '^[0-9a-f]{64}$' AND (status <> 'ready' OR sha256 IS NOT NULL));

ALTER TABLE "app"."import_batches"
    ADD CONSTRAINT "import_batches_status_check" CHECK (status IN ('review', 'confirmed', 'cancelled')),
    ADD CONSTRAINT "import_batches_confirmed_check" CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL)),
    ADD CONSTRAINT "import_batches_sha256_check" CHECK (file_sha256 ~ '^[0-9a-f]{64}$');

ALTER TABLE "app"."import_rows"
    ADD CONSTRAINT "import_rows_line_check" CHECK (line > 0),
    ADD CONSTRAINT "import_rows_outcome_check" CHECK (outcome IN ('ready', 'duplicate', 'possible', 'invalid', 'imported', 'skipped'));

ALTER TABLE "app"."audit_events"
    ADD CONSTRAINT "audit_events_actor_check" CHECK (
        CASE actor_type WHEN 'user' THEN actor_id IS NOT NULL WHEN 'system' THEN true ELSE false END);

-- Access functions. Created before the policies that call them.

-- The verified user of this transaction, or null. Set by src/server/db/client.ts.
CREATE FUNCTION "app"."current_user_id"() RETURNS uuid
    LANGUAGE sql STABLE SET search_path = ''
    AS $$ SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;

-- SECURITY DEFINER, so the check itself is not limited by the policies that use it.
CREATE FUNCTION "app"."can_access_workspace"(workspace_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $$ SELECT EXISTS (
        SELECT 1 FROM app.workspaces w WHERE w.id = $1 AND w.owner_id = app.current_user_id()
    ) $$;

-- The restricted role of the running app. It has no login here: its password is set outside migrations.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tradeaxis_app') THEN
        CREATE ROLE tradeaxis_app NOLOGIN NOINHERIT;
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tradeaxis_app' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) THEN
        RAISE EXCEPTION 'tradeaxis_app exists with rights it must not have';
    END IF;
END $$;

-- Grants. No default privileges: a new table stays closed until its own migration opens it.

REVOKE ALL ON SCHEMA "app" FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA "app" FROM PUBLIC;
GRANT USAGE ON SCHEMA "app" TO tradeaxis_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA "app" TO tradeaxis_app;

GRANT SELECT, INSERT ON "app"."user_profiles", "app"."workspaces" TO tradeaxis_app;
GRANT UPDATE (name, display_name, bio, country, style, timezone, photo_file_id, updated_at) ON "app"."user_profiles" TO tradeaxis_app;
-- Neither the owner nor the test marker can change.
GRANT UPDATE (name, base_currency, reporting_timezone, revision, updated_at) ON "app"."workspaces" TO tradeaxis_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
    "app"."prop_firms", "app"."accounts", "app"."account_connections", "app"."account_snapshots", "app"."sync_runs", "app"."trades",
    "app"."strategies", "app"."strategy_accounts", "app"."strategy_images", "app"."journal_entries", "app"."journal_images",
    "app"."ledger_entries", "app"."payout_settlements", "app"."goals", "app"."certificates", "app"."files", "app"."import_batches"
    TO tradeaxis_app;

-- Source values are never updated, only their links.
GRANT SELECT, INSERT, DELETE ON "app"."trade_deals", "app"."import_rows" TO tradeaxis_app;
GRANT UPDATE (trade_id) ON "app"."trade_deals" TO tradeaxis_app;
GRANT UPDATE (trade_id, ledger_entry_id) ON "app"."import_rows" TO tradeaxis_app;

-- Append-only.
GRANT SELECT, INSERT ON "app"."audit_events" TO tradeaxis_app;

-- Row level security. Without claims every policy denies.

ALTER TABLE "app"."user_profiles" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_select" ON "app"."user_profiles" FOR SELECT TO tradeaxis_app USING (id = (SELECT app.current_user_id()));
CREATE POLICY "own_insert" ON "app"."user_profiles" FOR INSERT TO tradeaxis_app
    WITH CHECK (id = (SELECT app.current_user_id()) AND photo_file_id IS NULL);
-- This table has no workspace, so no composite key protects the photo. The files policy hides other users' files here.
CREATE POLICY "own_update" ON "app"."user_profiles" FOR UPDATE TO tradeaxis_app USING (id = (SELECT app.current_user_id()))
    WITH CHECK (id = (SELECT app.current_user_id())
        AND (photo_file_id IS NULL OR EXISTS (SELECT 1 FROM app.files f WHERE f.id = photo_file_id AND f.purpose = 'profile')));

ALTER TABLE "app"."workspaces" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_select" ON "app"."workspaces" FOR SELECT TO tradeaxis_app USING (owner_id = (SELECT app.current_user_id()));
CREATE POLICY "own_insert" ON "app"."workspaces" FOR INSERT TO tradeaxis_app WITH CHECK (owner_id = (SELECT app.current_user_id()));
CREATE POLICY "own_update" ON "app"."workspaces" FOR UPDATE TO tradeaxis_app USING (owner_id = (SELECT app.current_user_id()))
    WITH CHECK (owner_id = (SELECT app.current_user_id()));

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['prop_firms', 'accounts', 'account_connections', 'account_snapshots', 'sync_runs', 'trades', 'trade_deals',
        'strategies', 'strategy_accounts', 'strategy_images', 'journal_entries', 'journal_images', 'ledger_entries', 'payout_settlements',
        'goals', 'certificates', 'files', 'import_batches', 'import_rows']
    LOOP
        EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY "workspace_select" ON app.%I FOR SELECT TO tradeaxis_app USING (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_insert" ON app.%I FOR INSERT TO tradeaxis_app WITH CHECK (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_update" ON app.%I FOR UPDATE TO tradeaxis_app USING (app.can_access_workspace(workspace_id)) WITH CHECK (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_delete" ON app.%I FOR DELETE TO tradeaxis_app USING (app.can_access_workspace(workspace_id))', t);
    END LOOP;
END $$;

ALTER TABLE "app"."audit_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "workspace_select" ON "app"."audit_events" FOR SELECT TO tradeaxis_app USING (app.can_access_workspace(workspace_id));
CREATE POLICY "workspace_insert" ON "app"."audit_events" FOR INSERT TO tradeaxis_app
    WITH CHECK (app.can_access_workspace(workspace_id) AND actor_id = (SELECT app.current_user_id()));
