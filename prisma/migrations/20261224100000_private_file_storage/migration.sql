-- P2H: private file storage. Additive: new nullable columns, stricter checks on tables that hold no rows yet (verified read-only on the
-- official project 2026-12-24: 0 files, 0 journal images, 0 strategy images, 0 certificates, no bucket, no storage policy), one private
-- bucket and its storage.objects policies. No existing value changes.

-- AlterTable
ALTER TABLE "app"."files" ADD COLUMN     "capture_account_id" UUID,
ADD COLUMN     "capture_deal_ticket" TEXT,
ADD COLUMN     "capture_position_id" TEXT,
ADD COLUMN     "capture_side" TEXT,
ADD COLUMN     "capture_symbol" TEXT,
ADD COLUMN     "capture_timeframe" TEXT,
ADD COLUMN     "captured_at" TIMESTAMPTZ(6),
ADD COLUMN     "client_key" TEXT,
ADD COLUMN     "height" INTEGER,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'upload',
ADD COLUMN     "target_id" UUID,
ADD COLUMN     "uploaded_by" UUID,
ADD COLUMN     "validated_at" TIMESTAMPTZ(6),
ADD COLUMN     "width" INTEGER;

-- CreateIndex
CREATE INDEX "files_status_updated_at_idx" ON "app"."files"("status", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "files_workspace_id_client_key_key" ON "app"."files"("workspace_id", "client_key");

-- CreateIndex
CREATE UNIQUE INDEX "journal_images_trade_id_position_key" ON "app"."journal_images"("trade_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "strategy_images_strategy_id_position_key" ON "app"."strategy_images"("strategy_id", "position");

-- Checks Prisma cannot express. The approved limits stay as they were in the app: journal 3 MB and 8 per trade (positions 0-7, unique
-- per trade, so concurrent uploads cannot pass 8), strategy 2 MB and 4 per strategy, certificates and receipts 3 MB, profile photo 2 MB.
-- 1 MB = 1,048,576 bytes.
ALTER TABLE "app"."files"
    DROP CONSTRAINT "files_size_check",
    DROP CONSTRAINT "files_sha256_check",
    ADD CONSTRAINT "files_size_check" CHECK (byte_size BETWEEN 1 AND
        CASE WHEN purpose IN ('strategy', 'profile') THEN 2 * 1048576 ELSE 3 * 1048576 END),
    ADD CONSTRAINT "files_sha256_check" CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    -- A file is shown only after the server stored, read back and validated it.
    ADD CONSTRAINT "files_ready_check" CHECK (status <> 'ready' OR (sha256 IS NOT NULL AND validated_at IS NOT NULL)),
    ADD CONSTRAINT "files_bucket_check" CHECK (bucket = 'workspace-files'),
    -- Metadata only, never a path: the object key is generated from ids.
    ADD CONSTRAINT "files_original_name_check" CHECK (char_length(original_name) BETWEEN 1 AND 255 AND original_name !~ '[/\\[:cntrl:]]'),
    ADD CONSTRAINT "files_client_key_check" CHECK (client_key ~ '^[A-Za-z0-9:_-]{8,200}$'),
    ADD CONSTRAINT "files_dimensions_check" CHECK (COALESCE(width > 0 AND height > 0 AND width <= 16384 AND height <= 16384, width IS NULL AND height IS NULL)),
    ADD CONSTRAINT "files_source_check" CHECK (source IN ('upload', 'mt5_capture')),
    -- An upload names its user and carries no capture provenance. A capture is a journal image with its account, side and time; anything
    -- the connector does not report stays null and is never filled in.
    ADD CONSTRAINT "files_provenance_check" CHECK (CASE source
        WHEN 'upload' THEN uploaded_by IS NOT NULL AND captured_at IS NULL AND capture_account_id IS NULL AND capture_side IS NULL
            AND capture_symbol IS NULL AND capture_timeframe IS NULL AND capture_deal_ticket IS NULL AND capture_position_id IS NULL
        WHEN 'mt5_capture' THEN purpose = 'journal' AND captured_at IS NOT NULL AND capture_account_id IS NOT NULL AND capture_side IS NOT NULL
        ELSE false END),
    ADD CONSTRAINT "files_capture_side_check" CHECK (capture_side IN ('entry', 'exit', 'other'));

ALTER TABLE "app"."journal_images"
    DROP CONSTRAINT "journal_images_category_check",
    ADD CONSTRAINT "journal_images_category_check" CHECK (category IN ('Trade chart', 'Entry', 'Exit', 'Analysis', 'Annotated chart', 'Other')),
    ADD CONSTRAINT "journal_images_source_check" CHECK (source IN ('upload', 'mt5_capture'));

-- A link names a file of the same workspace (composite keys) and of the matching purpose (this trigger). SECURITY DEFINER so the check
-- sees the file even where a policy would hide it; a missing file is left to the foreign key, which reports it.
CREATE FUNCTION "app"."check_file_purpose"() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
    AS $$
DECLARE
    expected text := TG_ARGV[0];
    linked uuid;
    found text;
BEGIN
    IF TG_TABLE_NAME = 'ledger_entries' THEN
        linked := NEW.receipt_file_id;
    ELSE
        linked := NEW.file_id;
    END IF;
    IF linked IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT f.purpose INTO found FROM app.files f WHERE f.id = linked AND f.workspace_id = NEW.workspace_id;
    IF found IS NOT NULL AND found <> expected THEN
        RAISE EXCEPTION 'file % is a % file, not %', linked, found, expected USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "app"."check_file_purpose"() FROM PUBLIC;

CREATE TRIGGER "journal_images_file_purpose" BEFORE INSERT OR UPDATE OF file_id ON "app"."journal_images"
    FOR EACH ROW EXECUTE FUNCTION app.check_file_purpose('journal');
CREATE TRIGGER "strategy_images_file_purpose" BEFORE INSERT OR UPDATE OF file_id ON "app"."strategy_images"
    FOR EACH ROW EXECUTE FUNCTION app.check_file_purpose('strategy');
CREATE TRIGGER "certificates_file_purpose" BEFORE INSERT OR UPDATE OF file_id ON "app"."certificates"
    FOR EACH ROW EXECUTE FUNCTION app.check_file_purpose('certificate');
CREATE TRIGGER "ledger_entries_receipt_purpose" BEFORE INSERT OR UPDATE OF receipt_file_id ON "app"."ledger_entries"
    FOR EACH ROW EXECUTE FUNCTION app.check_file_purpose('receipt');

-- A captured screenshot names an account of its own workspace. No foreign key: the permanent deletion of an account removes its trades and
-- their images first, and provenance must not block it.
CREATE FUNCTION "app"."check_capture_account"() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
    AS $$
BEGIN
    IF NEW.capture_account_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM app.accounts a WHERE a.id = NEW.capture_account_id AND a.workspace_id = NEW.workspace_id) THEN
        RAISE EXCEPTION 'capture account is not an account of this workspace' USING ERRCODE = 'foreign_key_violation';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "app"."check_capture_account"() FROM PUBLIC;
CREATE TRIGGER "files_capture_account" BEFORE INSERT OR UPDATE OF capture_account_id, workspace_id ON "app"."files"
    FOR EACH ROW EXECUTE FUNCTION app.check_capture_account();

-- Storage authorization. storage.objects policies call this one function, in a schema of its own that the Data API does not expose, so
-- the `authenticated` role gets no access to schema `app`. An object is reachable only through a file row of a workspace the signed-in
-- user owns:
--   insert: a `pending` row reserved by the server within the last 3 hours (the signed upload token lives 2 hours), at this exact key;
--   select: any row at this key (the server reads a pending object to validate it, and Storage reads before it deletes);
--   delete: a `pending` or `deleting` row; a `ready` file is first unlinked by the server in the record's transaction.
-- There is no update policy, so an object is never overwritten. The user comes from the verified JWT claims Storage sets.
CREATE SCHEMA "app_storage";
REVOKE ALL ON SCHEMA "app_storage" FROM PUBLIC;

CREATE FUNCTION "app_storage"."object_access"(bucket text, name text, operation text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $$ SELECT EXISTS (
        SELECT 1 FROM app.files f JOIN app.workspaces w ON w.id = f.workspace_id
        WHERE f.bucket = $1 AND f.object_key = $2
          AND w.owner_id = COALESCE(
              (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid,
              nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
          AND CASE $3
              WHEN 'insert' THEN f.status = 'pending' AND f.created_at > now() - interval '3 hours'
              WHEN 'select' THEN true
              WHEN 'delete' THEN f.status IN ('pending', 'deleting')
              ELSE false END
    ) $$;
REVOKE ALL ON FUNCTION "app_storage"."object_access"(text, text, text) FROM PUBLIC;

-- The bucket and its policies exist only on a Supabase database (migrations-and-ci.md). Plain PostgreSQL test databases skip this part.
DO $$
BEGIN
    -- A database without Storage, or one whose Storage server never ran its own migrations (no limit columns yet), is skipped; the
    -- post-apply check on the official project (operations.md) confirms the bucket and the three policies exist.
    IF to_regclass('storage.objects') IS NULL OR to_regclass('storage.buckets') IS NULL
       OR (SELECT count(*) FROM information_schema.columns
           WHERE table_schema = 'storage' AND table_name = 'buckets' AND column_name IN ('file_size_limit', 'allowed_mime_types')) < 2 THEN
        RAISE NOTICE 'storage schema not present: bucket and storage policies skipped';
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'workspace-files' AND public) THEN
        RAISE EXCEPTION 'bucket workspace-files exists and is public';
    END IF;
    -- Private. The bucket caps every object at 3 MB and these types; the server enforces each purpose's own, stricter limit.
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('workspace-files', 'workspace-files', false, 3145728,
            ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'])
    ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

    GRANT USAGE ON SCHEMA app_storage TO authenticated;
    GRANT EXECUTE ON FUNCTION app_storage.object_access(text, text, text) TO authenticated;

    EXECUTE $p$CREATE POLICY "tradeaxis_files_select" ON storage.objects FOR SELECT TO authenticated
        USING (bucket_id = 'workspace-files' AND app_storage.object_access(bucket_id, name, 'select'))$p$;
    EXECUTE $p$CREATE POLICY "tradeaxis_files_insert" ON storage.objects FOR INSERT TO authenticated
        WITH CHECK (bucket_id = 'workspace-files' AND app_storage.object_access(bucket_id, name, 'insert'))$p$;
    EXECUTE $p$CREATE POLICY "tradeaxis_files_delete" ON storage.objects FOR DELETE TO authenticated
        USING (bucket_id = 'workspace-files' AND app_storage.object_access(bucket_id, name, 'delete'))$p$;
END $$;
