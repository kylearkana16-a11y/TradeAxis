-- P2K.7: live MT5 figures shared by every server process. Additive: three small unlogged tables, their functions and one trigger. No
-- existing row, column, policy, grant or function changes. The app before this migration works on it; the app that uses it needs it. docs/backend/mt5-integration.md "P2K.7".

-- CreateTable
CREATE TABLE "app"."live_pictures" (
    "account_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "picture" JSONB,
    "digits" JSONB NOT NULL DEFAULT '{}',
    "sent_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "version" BIGINT NOT NULL,

    CONSTRAINT "live_pictures_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "app"."live_rooms" (
    "workspace_id" UUID NOT NULL,
    "records" BIGINT NOT NULL DEFAULT 0,
    "captures" BIGINT NOT NULL DEFAULT 0,
    "connections" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "live_rooms_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "app"."live_watchers" (
    "workspace_id" UUID NOT NULL,
    "instance" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "live_watchers_pkey" PRIMARY KEY ("workspace_id","instance")
);

-- CreateIndex
CREATE UNIQUE INDEX "live_pictures_workspace_id_account_id_key" ON "app"."live_pictures"("workspace_id", "account_id");

-- CreateIndex
CREATE INDEX "live_watchers_expires_at_idx" ON "app"."live_watchers"("expires_at");

-- AddForeignKey
ALTER TABLE "app"."live_pictures" ADD CONSTRAINT "live_pictures_workspace_id_account_id_fkey" FOREIGN KEY ("workspace_id", "account_id") REFERENCES "app"."accounts"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."live_rooms" ADD CONSTRAINT "live_rooms_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."live_watchers" ADD CONSTRAINT "live_watchers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- One overwritten row per account, never history. Unlogged: no write-ahead log; a database crash empties them and the next message (within
-- seconds) fills them again. Room in each page keeps the constant overwriting inside the page, and vacuum comes early.
ALTER TABLE "app"."live_pictures" SET UNLOGGED;
ALTER TABLE "app"."live_rooms" SET UNLOGGED;
ALTER TABLE "app"."live_watchers" SET UNLOGGED;
ALTER TABLE "app"."live_pictures" SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0.05, autovacuum_vacuum_threshold = 200);
ALTER TABLE "app"."live_watchers" SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0.05, autovacuum_vacuum_threshold = 200);

-- Enough for the 500 positions and 500 orders one message can hold.
ALTER TABLE "app"."live_pictures" ADD CONSTRAINT "live_pictures_size_check"
    CHECK ((picture IS NULL OR (jsonb_typeof(picture) = 'object' AND octet_length(picture::text) <= 1000000)) AND octet_length(digits::text) <= 200000);

-- No policy and no grant: reached only through the functions below.
ALTER TABLE "app"."live_pictures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."live_rooms" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."live_watchers" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "app"."live_pictures", "app"."live_rooms", "app"."live_watchers" FROM PUBLIC, tradeaxis_app;

-- Every change gets a number never used before, so a value seen once never returns, even after the tables were emptied.
CREATE SEQUENCE "app"."live_version" AS bigint;
REVOKE ALL ON SEQUENCE "app"."live_version" FROM PUBLIC, tradeaxis_app;

-- Stores the newest picture of the account that this device token is active for; the caller never names an account or workspace.
-- `expected`: the connections counter the caller's own check of this device was based on; null skips it (the caller has just checked).
-- outcome: stored; older (a newer message is known; nothing changed); recheck (a connection of the workspace changed since the check);
-- revoked (no active device has this token). `digits`: the known price digits when they are more than the message had.
-- `elsewhere`: another server process has an open page of this workspace.
CREATE FUNCTION "app"."live_put"(token text, expected bigint, server uuid, message jsonb, sent timestamptz,
    OUT outcome text, OUT saved bigint, OUT known_digits jsonb, OUT watched boolean, OUT elsewhere boolean)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    ws uuid;
    acc uuid;
    at timestamptz := clock_timestamp();
    given jsonb := coalesce(message -> 'digits', '{}');
BEGIN
    watched := false; elsewhere := false;
    SELECT d.workspace_id, d.account_id INTO ws, acc FROM app.connector_devices d WHERE d.token_hash = token AND d.status = 'active' AND d.account_id IS NOT NULL;
    IF NOT FOUND THEN
        outcome := 'revoked';
        RETURN;
    END IF;
    IF expected IS NOT NULL AND expected <> coalesce((SELECT r.connections FROM app.live_rooms r WHERE r.workspace_id = ws), 0) THEN
        outcome := 'recheck';
        RETURN;
    END IF;
    INSERT INTO app.live_pictures AS p (account_id, workspace_id, picture, digits, sent_at, received_at, version)
    VALUES (acc, ws, message - 'digits', given, sent, at, nextval('app.live_version'))
    ON CONFLICT (account_id) DO UPDATE SET
        picture = EXCLUDED.picture
            -- A quiet market keeps the time of its last change; an ordinary synchronization between two live messages does not end the stream.
            || CASE WHEN p.picture -> 'figures' = EXCLUDED.picture -> 'figures' AND p.picture -> 'positions' = EXCLUDED.picture -> 'positions'
                AND p.picture -> 'orders' = EXCLUDED.picture -> 'orders' THEN jsonb_build_object('changedAt', p.picture -> 'changedAt') ELSE '{}' END
            || CASE WHEN p.picture -> 'streaming' = 'true' AND p.received_at > at - interval '20 seconds' THEN '{"streaming": true}'::jsonb ELSE '{}' END,
        -- The connector reports a symbol's digits once. Beyond the bound only what is shown now and just reported stays.
        digits = CASE WHEN p.digits @> EXCLUDED.digits THEN p.digits
            WHEN (SELECT count(*) FROM jsonb_object_keys(p.digits || EXCLUDED.digits)) <= 1000 THEN p.digits || EXCLUDED.digits
            ELSE coalesce((SELECT jsonb_object_agg(k.key, k.value) FROM jsonb_each(p.digits) k
                WHERE k.key IN (SELECT x ->> 'symbol' FROM jsonb_array_elements(EXCLUDED.picture -> 'positions' || (EXCLUDED.picture -> 'orders')) x)), '{}') || EXCLUDED.digits END,
        sent_at = EXCLUDED.sent_at, received_at = EXCLUDED.received_at, version = EXCLUDED.version
        -- The connector's clock orders its messages. After a minute without any, another clock is accepted: the PC's clock was corrected.
        WHERE EXCLUDED.sent_at > p.sent_at OR (p.received_at < at - interval '60 seconds' AND EXCLUDED.sent_at <> p.sent_at)
    RETURNING p.version, p.digits INTO saved, known_digits;
    IF NOT FOUND THEN
        outcome := 'older';
    ELSE
        outcome := 'stored';
        IF known_digits = given THEN
            known_digits := NULL;
        END IF;
        -- Looked at again while the row is held: a disconnection committed meanwhile wins, and one still under way waits for this row and
        -- then empties it (trigger below).
        IF NOT EXISTS (SELECT 1 FROM app.connector_devices d WHERE d.token_hash = token AND d.status = 'active' AND d.account_id = acc) THEN
            UPDATE app.live_pictures p SET picture = NULL, version = nextval('app.live_version') WHERE p.account_id = acc;
            outcome := 'revoked'; saved := NULL; known_digits := NULL;
            RETURN;
        END IF;
    END IF;
    SELECT count(*) > 0, coalesce(bool_or(w.instance <> live_put.server), false) INTO watched, elsewhere
        FROM app.live_watchers w WHERE w.workspace_id = ws AND w.expires_at > at;
END $$;

-- The owner paused or resumed the account in the connector.
CREATE FUNCTION "app"."live_pause"(token text, paused boolean) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
    UPDATE app.live_pictures p SET picture = p.picture || jsonb_build_object('paused', live_pause.paused), version = nextval('app.live_version')
    FROM app.connector_devices d
    WHERE d.token_hash = token AND d.status = 'active' AND p.account_id = d.account_id AND p.workspace_id = d.workspace_id
        AND p.picture IS NOT NULL AND p.picture -> 'paused' IS DISTINCT FROM to_jsonb(live_pause.paused);
$$;

-- Something of this workspace changed: pages reload saved records or screenshots, servers check its connectors again. It carries no data.
CREATE FUNCTION "app"."live_bump"(workspace uuid, what text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    n bigint := nextval('app.live_version');
BEGIN
    IF what NOT IN ('records', 'captures', 'connections') THEN
        RAISE EXCEPTION 'invalid live change' USING ERRCODE = '22023';
    END IF;
    INSERT INTO app.live_rooms AS r (workspace_id, records, captures, connections)
    SELECT w.id, CASE what WHEN 'records' THEN n ELSE 0 END, CASE what WHEN 'captures' THEN n ELSE 0 END, CASE what WHEN 'connections' THEN n ELSE 0 END
        FROM app.workspaces w WHERE w.id = workspace
    ON CONFLICT (workspace_id) DO UPDATE SET
        records = CASE what WHEN 'records' THEN n ELSE r.records END, captures = CASE what WHEN 'captures' THEN n ELSE r.captures END,
        connections = CASE what WHEN 'connections' THEN n ELSE r.connections END;
    RETURN n;
END $$;

CREATE FUNCTION "app"."live_connections"(workspace uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce((SELECT r.connections FROM app.live_rooms r WHERE r.workspace_id = workspace), 0) $$;

-- What changed for the open pages of one server process. Page i belongs to session sessions[i] of user users[i] and asks for
-- workspaces[i]; ownership and the session are checked again at every call. `known`: account id to the version the caller has. Answer:
-- {"ended": [i, ...], "rooms": {workspace: {records, captures, connections, pictures: [{a, v, s, age, d, p}]}}}, p null once disconnected.
CREATE FUNCTION "app"."live_poll"(server uuid, workspaces uuid[], users uuid[], sessions uuid[], known jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    at timestamptz := clock_timestamp();
    ended jsonb;
    allowed uuid[];
BEGIN
    IF cardinality(workspaces) NOT BETWEEN 1 AND 500 OR cardinality(users) <> cardinality(workspaces) OR cardinality(sessions) <> cardinality(workspaces) THEN
        RAISE EXCEPTION 'invalid live request' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(jsonb_agg(c.i) FILTER (WHERE NOT c.ok), '[]'), coalesce(array_agg(DISTINCT c.w) FILTER (WHERE c.ok), '{}') INTO ended, allowed FROM (
        SELECT v.i, v.w, EXISTS (SELECT 1 FROM app.workspaces x WHERE x.id = v.w AND x.owner_id = v.u) AND NOT app.session_ended(v.u, v.s) AS ok
        FROM unnest(workspaces, users, sessions) WITH ORDINALITY v(w, u, s, i)) c;
    INSERT INTO app.live_watchers AS l (workspace_id, instance, expires_at)
        SELECT a.w, live_poll.server, at + interval '25 seconds' FROM unnest(allowed) a(w) ORDER BY 1
        ON CONFLICT (workspace_id, instance) DO UPDATE SET expires_at = EXCLUDED.expires_at WHERE l.expires_at < at + interval '15 seconds';
    IF random() < 0.01 THEN
        DELETE FROM app.live_watchers l WHERE (l.workspace_id, l.instance) IN (
            SELECT e.workspace_id, e.instance FROM app.live_watchers e WHERE e.expires_at < at LIMIT 200 FOR UPDATE SKIP LOCKED);
    END IF;
    RETURN jsonb_build_object('ended', ended, 'rooms', coalesce((
        SELECT jsonb_object_agg(a.w, jsonb_build_object('records', coalesce(r.records, 0), 'captures', coalesce(r.captures, 0), 'connections', coalesce(r.connections, 0),
            'pictures', coalesce((
                SELECT jsonb_agg(jsonb_build_object('a', p.account_id, 'v', p.version, 's', floor(extract(epoch FROM p.sent_at) * 1000),
                    'age', greatest(0, floor(extract(epoch FROM at - p.received_at) * 1000)), 'd', p.digits, 'p', p.picture))
                FROM app.live_pictures p WHERE p.workspace_id = a.w AND p.version IS DISTINCT FROM (known ->> p.account_id::text)::bigint), '[]')))
        FROM unnest(allowed) a(w) LEFT JOIN app.live_rooms r ON r.workspace_id = a.w), '{}'));
END $$;

-- The last page of a workspace closed on this server process.
CREATE FUNCTION "app"."live_unwatch"(server uuid, workspace uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ DELETE FROM app.live_watchers w WHERE w.workspace_id = workspace AND w.instance = live_unwatch.server $$;

-- An ended connection takes its live picture with it, in the same transaction, whichever way it ended.
CREATE FUNCTION "app"."live_device_ended"() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app.live_bump(OLD.workspace_id, 'connections');
    UPDATE app.live_pictures p SET picture = NULL, version = nextval('app.live_version') WHERE p.account_id = OLD.account_id AND p.picture IS NOT NULL;
    RETURN NULL;
END $$;
CREATE TRIGGER "connector_devices_live_ended" AFTER UPDATE OF status ON "app"."connector_devices"
    FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status <> 'active') EXECUTE FUNCTION "app"."live_device_ended"();

REVOKE ALL ON FUNCTION "app"."live_put"(text, bigint, uuid, jsonb, timestamptz), "app"."live_pause"(text, boolean), "app"."live_bump"(uuid, text),
    "app"."live_connections"(uuid), "app"."live_poll"(uuid, uuid[], uuid[], uuid[], jsonb), "app"."live_unwatch"(uuid, uuid), "app"."live_device_ended"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."live_put"(text, bigint, uuid, jsonb, timestamptz), "app"."live_pause"(text, boolean), "app"."live_bump"(uuid, text),
    "app"."live_connections"(uuid), "app"."live_poll"(uuid, uuid[], uuid[], uuid[], jsonb), "app"."live_unwatch"(uuid, uuid) TO tradeaxis_app;
