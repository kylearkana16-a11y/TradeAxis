-- P2K.5: profile and onboarding fields, consent records, session list and account deletion. Additive: seven profile columns, three tables and
-- four functions. No existing row's value, column, policy, grant, trigger or function changes. The app before this migration works on it; the
-- P2K.5 app needs it. docs/backend/security.md "Public accounts (P2K.5)".

-- AlterTable
ALTER TABLE "app"."user_profiles"
    ADD COLUMN "first_name" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "last_name" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "username" TEXT,
    ADD COLUMN "heard_from" TEXT,
    ADD COLUMN "onboarding" TEXT NOT NULL DEFAULT 'done',
    ADD COLUMN "guide_hidden" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "guide_done" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
-- Whoever already uses TradeAxis is not onboarded again. Everyone created from now on is.
ALTER TABLE "app"."user_profiles" ALTER COLUMN "onboarding" SET DEFAULT 'pending', ALTER COLUMN "guide_hidden" SET DEFAULT false;

-- CreateTable
CREATE TABLE "app"."user_consents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "document" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."user_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."account_deletions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subject" TEXT NOT NULL,
    "counts" JSONB NOT NULL,
    "completed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_profiles_username_key" ON "app"."user_profiles"("username");

-- CreateIndex
CREATE UNIQUE INDEX "account_deletions_subject_key" ON "app"."account_deletions"("subject");

-- CreateIndex
CREATE INDEX "user_consents_user_id_document_recorded_at_idx" ON "app"."user_consents"("user_id", "document", "recorded_at");

-- CreateIndex
CREATE INDEX "user_sessions_user_id_idx" ON "app"."user_sessions"("user_id");

-- AddForeignKey
ALTER TABLE "app"."user_consents" ADD CONSTRAINT "user_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app"."user_profiles"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "app"."user_sessions" ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app"."user_profiles"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE "app"."user_profiles"
    ADD CONSTRAINT "user_profiles_names_check" CHECK (char_length(first_name) <= 60 AND char_length(last_name) <= 60),
    ADD CONSTRAINT "user_profiles_username_check" CHECK (username ~ '^[a-z0-9_]{3,20}$'),
    ADD CONSTRAINT "user_profiles_heard_from_check" CHECK (heard_from IN ('facebook', 'instagram', 'tiktok', 'youtube', 'google', 'friend', 'community', 'other', 'undisclosed')),
    ADD CONSTRAINT "user_profiles_onboarding_check" CHECK (onboarding IN ('pending', 'done')),
    ADD CONSTRAINT "user_profiles_guide_done_check" CHECK (guide_done <@ ARRAY['download', 'explore']);
ALTER TABLE "app"."user_consents"
    ADD CONSTRAINT "user_consents_document_check" CHECK (document IN ('terms', 'privacy', 'processing', 'mt5_sync', 'screenshots', 'marketing')),
    ADD CONSTRAINT "user_consents_version_check" CHECK (char_length(version) BETWEEN 1 AND 40);
ALTER TABLE "app"."user_sessions" ADD CONSTRAINT "user_sessions_device_check" CHECK (char_length(device) <= 80);

GRANT UPDATE (first_name, last_name, username, heard_from, onboarding, guide_hidden, guide_done) ON "app"."user_profiles" TO tradeaxis_app;

ALTER TABLE "app"."user_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."user_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."account_deletions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "app"."user_consents", "app"."user_sessions", "app"."account_deletions" FROM PUBLIC, tradeaxis_app;

-- A consent record is only ever added. The database writes its time, so the app cannot date one.
GRANT SELECT, INSERT (user_id, document, version, granted) ON "app"."user_consents" TO tradeaxis_app;
CREATE POLICY "own_select" ON "app"."user_consents" FOR SELECT TO tradeaxis_app USING (user_id = (SELECT app.current_user_id()));
CREATE POLICY "own_insert" ON "app"."user_consents" FOR INSERT TO tradeaxis_app WITH CHECK (user_id = (SELECT app.current_user_id()));

-- Sessions change only through the functions below.
GRANT SELECT ON "app"."user_sessions" TO tradeaxis_app;
CREATE POLICY "own_select" ON "app"."user_sessions" FOR SELECT TO tradeaxis_app USING (user_id = (SELECT app.current_user_id()));
-- account_deletions has no policy and no grant: only app.delete_account writes it, and only the database owner reads it.

-- Whether a session was ended or its user deleted. An access token stays valid for up to an hour after that, so every transaction asks this.
CREATE FUNCTION "app"."session_ended"(who uuid, session uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM app.user_sessions s WHERE s.id = session AND s.ended_at IS NOT NULL)
        OR EXISTS (SELECT 1 FROM app.account_deletions d WHERE d.subject = encode(sha256(convert_to(who::text, 'UTF8')), 'hex'));
$$;

-- Notes that the user's session is in use, at most every ten minutes. A new one also clears the user's long finished ones.
CREATE FUNCTION "app"."touch_session"(session uuid, label text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    me uuid := app.current_user_id();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'no user' USING ERRCODE = '42501';
    END IF;
    UPDATE app.user_sessions s SET last_seen_at = now() WHERE s.id = session AND s.user_id = me AND s.ended_at IS NULL AND s.last_seen_at < now() - interval '10 minutes';
    IF FOUND OR EXISTS (SELECT 1 FROM app.user_sessions s WHERE s.id = session) THEN
        RETURN;
    END IF;
    DELETE FROM app.user_sessions s WHERE s.user_id = me AND (s.ended_at < now() - interval '1 day' OR s.last_seen_at < now() - interval '90 days');
    INSERT INTO app.user_sessions (id, user_id, device) VALUES (session, me, left(label, 80)) ON CONFLICT (id) DO NOTHING;
END $$;

-- Ends one of the user's sessions, or with no target all of them, except `keep`. Supabase's own session goes too, so it can never be renewed.
CREATE FUNCTION "app"."end_sessions"(target uuid, keep uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    me uuid := app.current_user_id();
    ended integer;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'no user' USING ERRCODE = '42501';
    END IF;
    IF to_regclass('auth.sessions') IS NOT NULL THEN
        -- Sessions that never opened a page are listed as well, so their access tokens stop working too.
        EXECUTE 'INSERT INTO app.user_sessions (id, user_id) SELECT a.id, a.user_id FROM auth.sessions a WHERE a.user_id = $1 AND ($2 IS NULL OR a.id = $2)
            AND a.id IS DISTINCT FROM $3 AND EXISTS (SELECT 1 FROM app.user_profiles p WHERE p.id = $1) ON CONFLICT (id) DO NOTHING' USING me, target, keep;
        EXECUTE 'DELETE FROM auth.sessions a WHERE a.user_id = $1 AND ($2 IS NULL OR a.id = $2) AND a.id IS DISTINCT FROM $3' USING me, target, keep;
    END IF;
    UPDATE app.user_sessions s SET ended_at = now() WHERE s.user_id = me AND s.ended_at IS NULL AND (target IS NULL OR s.id = target) AND s.id IS DISTINCT FROM keep;
    GET DIAGNOSTICS ended = ROW_COUNT;
    RETURN ended;
END $$;

-- Permanently deletes the signed-in user: every workspace with all records, the profile and the sign-in account, in one transaction. The app
-- removes the private files first, because only the Storage API removes objects; while one is left nothing is deleted. What stays is one line
-- without a name, an address or an amount: a hash of the user id, three counts and the time.
CREATE FUNCTION "app"."delete_account"() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    me uuid := app.current_user_id();
    mine uuid[];
    counts jsonb;
    stored boolean := false;
BEGIN
    PERFORM 1 FROM app.user_profiles p WHERE p.id = me FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'no user' USING ERRCODE = '42501';
    END IF;
    SELECT coalesce(array_agg(w.id), '{}') INTO mine FROM app.workspaces w WHERE w.owner_id = me;
    PERFORM 1 FROM app.workspaces w WHERE w.id = ANY (mine) FOR UPDATE;
    IF to_regclass('storage.objects') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = ''workspace-files'' AND split_part(o.name, ''/'', 1) = ANY ($1::text[]))' INTO stored USING mine;
    END IF;
    IF stored OR EXISTS (SELECT 1 FROM app.files f WHERE f.workspace_id = ANY (mine)) THEN
        RAISE EXCEPTION 'private files are left' USING ERRCODE = 'TX005';
    END IF;
    SELECT jsonb_build_object('accounts', (SELECT count(*) FROM app.accounts a WHERE a.workspace_id = ANY (mine)),
        'trades', (SELECT count(*) FROM app.trades t WHERE t.workspace_id = ANY (mine)),
        'ledger_entries', (SELECT count(*) FROM app.ledger_entries l WHERE l.workspace_id = ANY (mine))) INTO counts;
    DELETE FROM app.connector_devices x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.trade_captures x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.goals x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.payout_settlements x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.import_rows x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.ledger_entries x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.accounts x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.strategies x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.prop_firms x WHERE x.workspace_id = ANY (mine);
    -- A corrected rate points at the one it replaced, so the newest go first.
    LOOP
        DELETE FROM app.exchange_rates x WHERE x.workspace_id = ANY (mine) AND NOT EXISTS (SELECT 1 FROM app.exchange_rates n WHERE n.workspace_id = x.workspace_id AND n.supersedes_id = x.id);
        EXIT WHEN NOT FOUND;
    END LOOP;
    DELETE FROM app.audit_events x WHERE x.workspace_id = ANY (mine);
    DELETE FROM app.workspaces x WHERE x.id = ANY (mine);
    DELETE FROM app.user_profiles x WHERE x.id = me;
    INSERT INTO app.account_deletions (subject, counts) VALUES (encode(sha256(convert_to(me::text, 'UTF8')), 'hex'), counts);
    IF to_regclass('auth.users') IS NOT NULL THEN
        EXECUTE 'DELETE FROM auth.users WHERE id = $1' USING me;
    END IF;
END $$;

REVOKE ALL ON FUNCTION "app"."session_ended"(uuid, uuid), "app"."touch_session"(uuid, text), "app"."end_sessions"(uuid, uuid), "app"."delete_account"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."session_ended"(uuid, uuid), "app"."touch_session"(uuid, text), "app"."end_sessions"(uuid, uuid), "app"."delete_account"() TO tradeaxis_app;
