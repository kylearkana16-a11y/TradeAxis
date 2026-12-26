-- P2K.4: shared rate limits, storage quota and connected-account limit. Additive: three tables, their functions and three triggers. No
-- existing row, column, policy, grant or function changes, and no existing file, account or connection is removed when it is over a new
-- limit; only new ones are refused. The app before this migration works on it. docs/backend/security.md "Usage controls (P2K.4)".

-- CreateTable
CREATE TABLE "app"."usage_limits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID,
    "storage_bytes" BIGINT NOT NULL,
    "connected_accounts" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."rate_limits" (
    "key" TEXT NOT NULL,
    "used" BIGINT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "app"."usage_slots" (
    "key" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "token" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "usage_slots_pkey" PRIMARY KEY ("key","slot")
);

-- CreateIndex
CREATE UNIQUE INDEX "usage_limits_workspace_id_key" ON "app"."usage_limits"("workspace_id");

-- CreateIndex
CREATE INDEX "rate_limits_expires_at_idx" ON "app"."rate_limits"("expires_at");

-- CreateIndex
CREATE INDEX "usage_slots_expires_at_idx" ON "app"."usage_slots"("expires_at");

-- AddForeignKey
ALTER TABLE "app"."usage_limits" ADD CONSTRAINT "usage_limits_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Counters live minutes. Unlogged: no write-ahead log, and a database crash only starts the counts again. Room in each page keeps a
-- repeated count from touching an index.
ALTER TABLE "app"."rate_limits" SET UNLOGGED;
ALTER TABLE "app"."usage_slots" SET UNLOGGED;
ALTER TABLE "app"."rate_limits" SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0.05, autovacuum_vacuum_threshold = 500);

ALTER TABLE "app"."usage_limits"
    ADD CONSTRAINT "usage_limits_storage_check" CHECK (storage_bytes >= 0),
    ADD CONSTRAINT "usage_limits_accounts_check" CHECK (connected_accounts BETWEEN 0 AND 1000);
ALTER TABLE "app"."rate_limits" ADD CONSTRAINT "rate_limits_key_check" CHECK (char_length(key) BETWEEN 1 AND 100);
ALTER TABLE "app"."usage_slots" ADD CONSTRAINT "usage_slots_key_check" CHECK (char_length(key) BETWEEN 1 AND 100);

-- One default for every workspace (no workspace named); a row naming a workspace replaces it there. The app reads limits and never changes
-- them: only the database owner does.
CREATE UNIQUE INDEX "usage_limits_default_key" ON "app"."usage_limits" ((true)) WHERE workspace_id IS NULL;
INSERT INTO "app"."usage_limits" (workspace_id, storage_bytes, connected_accounts) VALUES (NULL, 104857600, 8);

ALTER TABLE "app"."usage_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."rate_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."usage_slots" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "app"."usage_limits", "app"."rate_limits", "app"."usage_slots" FROM PUBLIC, tradeaxis_app;
GRANT SELECT ON "app"."usage_limits" TO tradeaxis_app;
CREATE POLICY "workspace_select" ON "app"."usage_limits" FOR SELECT TO tradeaxis_app
    USING (workspace_id IS NULL OR workspace_id = ANY (ARRAY(SELECT w.id FROM app.workspaces w WHERE w.owner_id = (SELECT app.current_user_id()))));
-- rate_limits and usage_slots have no policy and no grant: they are reached only through the functions below.

-- Counts `cost` uses on each key, in the given order, and stops at the first key that is used up. One statement on one row per key, so
-- simultaneous callers of any number of servers are counted one after another. `granted` is how much of the cost still fitted; a refused
-- call adds nothing. `ends_in`: seconds until the (last asked) window ends, rounded up when refused and down when granted.
CREATE FUNCTION "app"."take_rate"(keys text[], limits integer[], seconds integer[], cost integer,
    OUT granted integer, OUT ends_in integer, OUT refused integer)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    total bigint;
    ends timestamptz;
BEGIN
    granted := cost; ends_in := 0; refused := 0;
    IF cost < 1 OR cost > 1000 OR cardinality(keys) NOT BETWEEN 1 AND 5 OR cardinality(limits) <> cardinality(keys) OR cardinality(seconds) <> cardinality(keys) THEN
        RAISE EXCEPTION 'invalid rate request' USING ERRCODE = '22023';
    END IF;
    FOR i IN 1 .. cardinality(keys) LOOP
        INSERT INTO app.rate_limits AS r (key, used, expires_at) VALUES (keys[i], cost, clock_timestamp() + make_interval(secs => seconds[i]))
        ON CONFLICT (key) DO UPDATE SET
            used = CASE WHEN r.expires_at <= clock_timestamp() THEN cost ELSE r.used + cost END,
            expires_at = CASE WHEN r.expires_at <= clock_timestamp() THEN EXCLUDED.expires_at ELSE r.expires_at END
            WHERE r.expires_at <= clock_timestamp() OR r.used < limits[i]
        RETURNING r.used, r.expires_at INTO total, ends;
        IF NOT FOUND THEN
            SELECT r.expires_at INTO ends FROM app.rate_limits r WHERE r.key = keys[i];
            granted := 0; refused := i;
            ends_in := greatest(1, ceil(extract(epoch FROM coalesce(ends, clock_timestamp()) - clock_timestamp())))::integer;
            EXIT;
        END IF;
        ends_in := greatest(0, floor(extract(epoch FROM ends - clock_timestamp())))::integer;
        granted := least(granted, cost - greatest(total - limits[i], 0))::integer;
    END LOOP;
    -- Expired counts go a few at a time with ordinary calls: about ten removed for each one added, so the table holds only live windows.
    IF random() < 0.02 THEN
        DELETE FROM app.rate_limits d WHERE d.key IN (
            SELECT e.key FROM app.rate_limits e WHERE e.expires_at < clock_timestamp() ORDER BY e.expires_at LIMIT 500 FOR UPDATE SKIP LOCKED);
    END IF;
END $$;

-- Gives one use back on each key (a sign-in that succeeded is not an attempt).
CREATE FUNCTION "app"."refund_rate"(keys text[]) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
    UPDATE app.rate_limits r SET used = r.used - 1
    WHERE r.key IN (SELECT l.key FROM app.rate_limits l WHERE l.key = ANY (keys) ORDER BY array_position(keys, l.key) FOR UPDATE) AND r.used > 0;
$$;

-- Takes one of `places` for `key`, or returns null when all are taken. A server that stopped loses its place after `seconds`.
CREATE FUNCTION "app"."take_slot"(slot_key text, places integer, seconds integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    mine uuid := gen_random_uuid();
BEGIN
    IF places NOT BETWEEN 1 AND 20 OR seconds NOT BETWEEN 1 AND 3600 THEN
        RAISE EXCEPTION 'invalid slot request' USING ERRCODE = '22023';
    END IF;
    FOR i IN 1 .. places LOOP
        INSERT INTO app.usage_slots AS s (key, slot, token, expires_at) VALUES (slot_key, i, mine, clock_timestamp() + make_interval(secs => seconds))
        ON CONFLICT (key, slot) DO UPDATE SET token = EXCLUDED.token, expires_at = EXCLUDED.expires_at WHERE s.expires_at <= clock_timestamp();
        IF FOUND THEN
            DELETE FROM app.usage_slots d WHERE (d.key, d.slot) IN (
                SELECT e.key, e.slot FROM app.usage_slots e WHERE e.expires_at < clock_timestamp() LIMIT 20 FOR UPDATE SKIP LOCKED);
            RETURN mine;
        END IF;
    END LOOP;
    RETURN NULL;
END $$;

CREATE FUNCTION "app"."release_slot"(slot_key text, held uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ DELETE FROM app.usage_slots WHERE key = slot_key AND token = held $$;

-- Storage a workspace uses, as the caller may see it (row level security applies). `stored`: objects that exist or may still exist, until
-- their removal was confirmed and the row went. `reserved`: uploads under way and automatic screenshots waiting to be saved. Refused
-- content and abandoned reservations never had an object.
CREATE FUNCTION "app"."storage_usage"(workspace uuid, OUT stored bigint, OUT reserved bigint)
    LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(sum(f.byte_size) FILTER (WHERE f.status IN ('ready', 'failed', 'deleting') OR (f.status = 'expired' AND f.failure_reason IS DISTINCT FROM 'abandoned')), 0)::bigint,
        (coalesce(sum(f.byte_size) FILTER (WHERE f.status IN ('pending', 'validating')), 0)
            + (SELECT coalesce(sum(c.byte_size), 0) FROM app.trade_captures c WHERE c.workspace_id = workspace AND c.status IN ('authorized', 'received')))::bigint
    FROM app.files f WHERE f.workspace_id = workspace;
$$;

-- The limits of a workspace: its own row, else the default. Without any row the approved public-testing values apply.
CREATE FUNCTION "app"."usage_limits_of"(workspace uuid, OUT storage_bytes bigint, OUT connected_accounts integer)
    LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce((array_agg(l.storage_bytes ORDER BY l.workspace_id NULLS LAST))[1], 104857600),
        coalesce((array_agg(l.connected_accounts ORDER BY l.workspace_id NULLS LAST))[1], 8)
    FROM app.usage_limits l WHERE l.workspace_id = workspace OR l.workspace_id IS NULL;
$$;

-- One lock per workspace and quota, held to the end of the transaction: simultaneous reservations are decided one after another.
CREATE FUNCTION "app"."lock_usage"(kind text, workspace uuid) RETURNS void
    LANGUAGE sql SET search_path = pg_catalog, pg_temp
AS $$ SELECT pg_advisory_xact_lock(hashtextextended(kind || ':' || workspace::text, 0)) $$;

CREATE FUNCTION "app"."storage_quota"() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    total bigint;
    allowed bigint;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.byte_size > OLD.byte_size THEN
            RAISE EXCEPTION 'a file is never larger than its reservation' USING ERRCODE = 'TX002';
        END IF;
        RETURN NEW;
    END IF;
    -- A screenshot's room was reserved when its upload was authorized; saving it only moves the bytes.
    IF TG_TABLE_NAME = 'files' AND to_jsonb(NEW) ->> 'source' = 'mt5_capture' THEN
        RETURN NEW;
    END IF;
    PERFORM app.lock_usage('storage', NEW.workspace_id);
    IF TG_TABLE_NAME = 'files' AND (SELECT count(*) FROM app.files f WHERE f.workspace_id = NEW.workspace_id AND f.status IN ('pending', 'validating')) >= 20 THEN
        RAISE EXCEPTION 'too many unfinished uploads' USING ERRCODE = 'TX003';
    END IF;
    SELECT u.stored + u.reserved INTO total FROM app.storage_usage(NEW.workspace_id) u;
    SELECT l.storage_bytes INTO allowed FROM app.usage_limits_of(NEW.workspace_id) l;
    IF total + NEW.byte_size > allowed THEN
        RAISE EXCEPTION 'workspace storage is full' USING ERRCODE = 'TX001';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER "files_storage_quota" BEFORE INSERT OR UPDATE OF byte_size ON "app"."files" FOR EACH ROW EXECUTE FUNCTION "app"."storage_quota"();
CREATE TRIGGER "trade_captures_storage_quota" BEFORE INSERT ON "app"."trade_captures"
    FOR EACH ROW WHEN (NEW.status = 'authorized') EXECUTE FUNCTION "app"."storage_quota"();

-- Accounts with an active connector. Checked only when a connector becomes active or changes account, never during synchronization.
CREATE FUNCTION "app"."connected_account_limit"() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.status <> 'active' OR NEW.account_id IS NULL OR (TG_OP = 'UPDATE' AND OLD.status = 'active' AND OLD.account_id = NEW.account_id) THEN
        RETURN NEW;
    END IF;
    PERFORM app.lock_usage('accounts', NEW.workspace_id);
    IF (SELECT count(DISTINCT d.account_id) FROM app.connector_devices d
            WHERE d.workspace_id = NEW.workspace_id AND d.status = 'active' AND d.account_id <> NEW.account_id)
        >= (SELECT l.connected_accounts FROM app.usage_limits_of(NEW.workspace_id) l) THEN
        RAISE EXCEPTION 'connected account limit reached' USING ERRCODE = 'TX004';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER "connector_devices_account_limit" BEFORE INSERT OR UPDATE OF status, account_id ON "app"."connector_devices"
    FOR EACH ROW EXECUTE FUNCTION "app"."connected_account_limit"();

REVOKE ALL ON FUNCTION "app"."take_rate"(text[], integer[], integer[], integer), "app"."refund_rate"(text[]), "app"."take_slot"(text, integer, integer),
    "app"."release_slot"(text, uuid), "app"."storage_usage"(uuid), "app"."usage_limits_of"(uuid), "app"."lock_usage"(text, uuid),
    "app"."storage_quota"(), "app"."connected_account_limit"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."take_rate"(text[], integer[], integer[], integer), "app"."refund_rate"(text[]), "app"."take_slot"(text, integer, integer),
    "app"."release_slot"(text, uuid), "app"."storage_usage"(uuid), "app"."usage_limits_of"(uuid), "app"."lock_usage"(text, uuid) TO tradeaxis_app;
