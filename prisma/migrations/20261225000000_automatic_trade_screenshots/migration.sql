-- P2J-R1: automatic trade screenshots (consent-based), a genuine Paused connection state and broker symbol precision. Forward only and
-- additive: two new tables, new columns with constant defaults or nulls on two tables, one widened event-kind check. No existing row is
-- rewritten or removed; every new switch starts OFF. P2J-R1 final corrections: the live MT5 figures of the newest connector message on
-- account_connections (the throttled snapshot history is unchanged), burst and device-revocation reasons, and the not_permitted status.
--
-- The connector has no user session, and Storage writes only with the owner's own session (P2H-R). So the connector never writes to
-- Storage and receives no Storage authorization of any kind: it sends validated bytes to this server against a single-use upload ticket;
-- they wait in `trade_captures.content` (bounded size, count and age) until the owner's session publishes them through the unchanged P2H-R
-- path (write once, read back, SHA-256, ready), after which the bytes are dropped from the row. No storage policy changes.

-- AlterTable
ALTER TABLE "app"."account_connections" ADD COLUMN     "capture_consent_at" TIMESTAMPTZ(6),
ADD COLUMN     "capture_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "capture_entry" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "capture_exit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "capture_revoked_at" TIMESTAMPTZ(6),
ADD COLUMN     "live_balance" DECIMAL(20,2),
ADD COLUMN     "live_credit" DECIMAL(20,2),
ADD COLUMN     "live_equity" DECIMAL(20,2),
ADD COLUMN     "live_floating_pl" DECIMAL(20,2),
ADD COLUMN     "live_free_margin" DECIMAL(20,2),
ADD COLUMN     "live_margin" DECIMAL(20,2),
ADD COLUMN     "live_margin_level" DECIMAL(20,2),
ADD COLUMN     "live_observed_at" TIMESTAMPTZ(6),
ADD COLUMN     "live_positions_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "app"."connector_devices" ADD COLUMN     "capture_status" TEXT,
ADD COLUMN     "paused_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "app"."account_symbols" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "symbol" TEXT NOT NULL,
    "digits" SMALLINT NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_symbols_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."trade_captures" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "device_id" UUID,
    "deal_ticket" TEXT NOT NULL,
    "order_ticket" TEXT,
    "position_id" TEXT,
    "symbol" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "timeframe" TEXT,
    "executed_at" TIMESTAMPTZ(6),
    "captured_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL,
    "sha256" TEXT,
    "byte_size" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "content" BYTEA,
    "upload_token_sha256" TEXT,
    "upload_expires_at" TIMESTAMPTZ(6),
    "file_id" UUID,
    "trade_id" UUID,
    "failure_reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trade_captures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "account_symbols_workspace_id_account_id_idx" ON "app"."account_symbols"("workspace_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_symbols_account_id_symbol_key" ON "app"."account_symbols"("account_id", "symbol");

-- CreateIndex
CREATE INDEX "trade_captures_workspace_id_status_idx" ON "app"."trade_captures"("workspace_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "trade_captures_account_id_deal_ticket_side_key" ON "app"."trade_captures"("account_id", "deal_ticket", "side");

-- AddForeignKey
ALTER TABLE "app"."account_symbols" ADD CONSTRAINT "account_symbols_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."account_symbols" ADD CONSTRAINT "account_symbols_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trade_captures" ADD CONSTRAINT "trade_captures_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."trade_captures" ADD CONSTRAINT "trade_captures_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- Checks.
ALTER TABLE "app"."account_connections"
    -- Capture can be on only after explicit consent; revoking clears every switch.
    ADD CONSTRAINT "account_connections_capture_consent_check" CHECK (
        (NOT capture_enabled AND NOT capture_entry AND NOT capture_exit) OR capture_consent_at IS NOT NULL),
    -- Live MT5 figures of the newest connector message: the balance and its time arrive together, never one without the other.
    ADD CONSTRAINT "account_connections_live_check" CHECK ((live_balance IS NULL) = (live_observed_at IS NULL));

ALTER TABLE "app"."connector_devices"
    ADD CONSTRAINT "connector_devices_capture_status_check" CHECK (
        COALESCE(capture_status IN ('disabled', 'not_installed', 'ready', 'unavailable', 'failed', 'not_permitted'), true));

ALTER TABLE "app"."trading_events"
    DROP CONSTRAINT "trading_events_kind_check",
    ADD CONSTRAINT "trading_events_kind_check" CHECK (kind IN ('position_opened', 'tp_executed', 'sl_executed', 'stop_out', 'partial_close',
        'full_close', 'connection_lost', 'connection_restored', 'sync_stale', 'risk_limit_warning', 'sync_paused', 'sync_resumed'));

ALTER TABLE "app"."account_symbols"
    ADD CONSTRAINT "account_symbols_symbol_check" CHECK (symbol ~ '^[A-Za-z0-9#][A-Za-z0-9._#+-]{0,31}$'),
    ADD CONSTRAINT "account_symbols_digits_check" CHECK (digits BETWEEN 0 AND 10);

ALTER TABLE "app"."trade_captures"
    ADD CONSTRAINT "trade_captures_status_check" CHECK (status IN ('authorized', 'received', 'publishing', 'published', 'unavailable',
        'rejected', 'expired', 'withdrawn', 'limit', 'failed')),
    ADD CONSTRAINT "trade_captures_side_check" CHECK (side IN ('entry', 'exit')),
    ADD CONSTRAINT "trade_captures_ticket_check" CHECK (deal_ticket ~ '^[0-9]{1,20}$'
        AND COALESCE(order_ticket ~ '^[0-9]{1,20}$', true) AND COALESCE(position_id ~ '^[0-9]{1,20}$', true)),
    ADD CONSTRAINT "trade_captures_symbol_check" CHECK (symbol ~ '^[A-Za-z0-9#][A-Za-z0-9._#+-]{0,31}$'),
    ADD CONSTRAINT "trade_captures_timeframe_check" CHECK (COALESCE(timeframe ~ '^(M[0-9]{1,2}|H[0-9]{1,2}|D1|W1|MN1)$', true)),
    -- An image has its checksum and size from the authorization on; an "unavailable" report has neither.
    ADD CONSTRAINT "trade_captures_image_check" CHECK ((status = 'unavailable') = (sha256 IS NULL)
        AND COALESCE(sha256 ~ '^[0-9a-f]{64}$', true) AND (sha256 IS NULL) = (byte_size IS NULL)
        AND COALESCE(byte_size BETWEEN 1 AND 3145728, true)
        AND COALESCE(width BETWEEN 1 AND 16384 AND height BETWEEN 1 AND 16384, width IS NULL AND height IS NULL)),
    -- Bytes are held only while waiting for publication, and they are exactly the authorized size.
    ADD CONSTRAINT "trade_captures_content_check" CHECK ((content IS NOT NULL) = (status IN ('received', 'publishing'))
        AND COALESCE(octet_length(content) = byte_size, true)),
    -- The upload ticket exists only while authorized; its SHA-256 is stored, never the ticket.
    ADD CONSTRAINT "trade_captures_ticket_hash_check" CHECK ((upload_token_sha256 IS NOT NULL) = (status = 'authorized')
        AND COALESCE(upload_token_sha256 ~ '^[0-9a-f]{64}$', true) AND (status <> 'authorized' OR upload_expires_at IS NOT NULL)),
    ADD CONSTRAINT "trade_captures_published_check" CHECK (status <> 'published' OR file_id IS NOT NULL),
    ADD CONSTRAINT "trade_captures_failure_check" CHECK (COALESCE(failure_reason IN ('content', 'checksum', 'expired', 'consent', 'limit',
        'publish', 'trade', 'chart_unavailable', 'capture_failed', 'timeout', 'queue_full', 'busy', 'device'), true)),
    ADD CONSTRAINT "trade_captures_attempts_check" CHECK (attempts BETWEEN 0 AND 100);

-- The capture lifecycle, in the database so no code path can skip a step or rewrite what was authorized. SECURITY INVOKER: it reads only
-- the row being written.
--   authorized  -> received (bytes validated), expired, rejected, withdrawn
--   received    -> publishing, expired, withdrawn, limit, failed
--   publishing  -> published, received (retry), failed, limit, withdrawn
--   published, unavailable, rejected, expired, withdrawn, limit, failed: final (only the trade link of a report may be filled in later)
CREATE FUNCTION "app"."trade_captures_lifecycle"() RETURNS trigger
    LANGUAGE plpgsql SET search_path = ''
    AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status NOT IN ('authorized', 'unavailable') OR NEW.content IS NOT NULL OR NEW.file_id IS NOT NULL THEN
            RAISE EXCEPTION 'a capture starts as an upload authorization or an unavailable report' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.id <> OLD.id OR NEW.account_id <> OLD.account_id OR NEW.deal_ticket <> OLD.deal_ticket OR NEW.side <> OLD.side
       OR NEW.symbol <> OLD.symbol OR NEW.captured_at <> OLD.captured_at OR NEW.sha256 IS DISTINCT FROM OLD.sha256
       OR NEW.byte_size IS DISTINCT FROM OLD.byte_size OR NEW.position_id IS DISTINCT FROM OLD.position_id
       OR NEW.order_ticket IS DISTINCT FROM OLD.order_ticket OR NEW.device_id IS DISTINCT FROM OLD.device_id
       OR NEW.timeframe IS DISTINCT FROM OLD.timeframe OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'a capture''s identity never changes' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
        (OLD.status = 'authorized' AND NEW.status IN ('received', 'expired', 'rejected', 'withdrawn'))
        OR (OLD.status = 'received' AND NEW.status IN ('publishing', 'expired', 'withdrawn', 'limit', 'failed'))
        OR (OLD.status = 'publishing' AND NEW.status IN ('published', 'received', 'failed', 'limit', 'withdrawn'))) THEN
        RAISE EXCEPTION 'capture status cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    -- Bytes arrive once, with the step that validated them, and never change afterwards.
    IF NEW.content IS NOT NULL AND NOT (OLD.content IS NOT NULL AND NEW.content = OLD.content)
       AND NOT (OLD.status = 'authorized' AND NEW.status = 'received') THEN
        RAISE EXCEPTION 'capture bytes are stored only when their upload is validated' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status IN ('published', 'unavailable', 'rejected', 'expired', 'withdrawn', 'limit', 'failed')
       AND (NEW.file_id IS DISTINCT FROM OLD.file_id OR NEW.width IS DISTINCT FROM OLD.width OR NEW.height IS DISTINCT FROM OLD.height) THEN
        RAISE EXCEPTION 'a finished capture is not changed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "app"."trade_captures_lifecycle"() FROM PUBLIC;
CREATE TRIGGER "trade_captures_lifecycle" BEFORE INSERT OR UPDATE ON "app"."trade_captures"
    FOR EACH ROW EXECUTE FUNCTION app.trade_captures_lifecycle();

-- Grants. Ids, workspaces and the authorized identity of a capture never change (also enforced by the trigger above).
GRANT SELECT, INSERT, DELETE ON "app"."account_symbols" TO tradeaxis_app;
GRANT UPDATE (digits, observed_at, updated_at) ON "app"."account_symbols" TO tradeaxis_app;
GRANT SELECT, INSERT, DELETE ON "app"."trade_captures" TO tradeaxis_app;
GRANT UPDATE (status, content, width, height, upload_token_sha256, upload_expires_at, file_id, trade_id, executed_at, failure_reason,
    attempts, expires_at, updated_at) ON "app"."trade_captures" TO tradeaxis_app;
GRANT UPDATE (paused_at, capture_status) ON "app"."connector_devices" TO tradeaxis_app;

-- Row level security, as on every workspace table.
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['account_symbols', 'trade_captures']
    LOOP
        EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY "workspace_select" ON app.%I FOR SELECT TO tradeaxis_app USING (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_insert" ON app.%I FOR INSERT TO tradeaxis_app WITH CHECK (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_update" ON app.%I FOR UPDATE TO tradeaxis_app USING (app.can_access_workspace(workspace_id)) WITH CHECK (app.can_access_workspace(workspace_id))', t);
        EXECUTE format('CREATE POLICY "workspace_delete" ON app.%I FOR DELETE TO tradeaxis_app USING (app.can_access_workspace(workspace_id))', t);
    END LOOP;
END $$;
