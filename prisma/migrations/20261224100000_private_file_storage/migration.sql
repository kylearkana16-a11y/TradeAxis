-- P2H + P2H-R: private file storage with a strict upload lifecycle. Additive: new nullable columns, stricter checks on tables that hold no
-- rows yet (verified read-only on the official project 2026-12-24: 0 files, 0 journal images, 0 strategy images, 0 certificates, no bucket,
-- no storage policy), one private bucket and its storage.objects policies. No existing value changes.
--
-- P2H-R (supersedes the P2H draft 584924d9...ffa8, never applied): the browser no longer receives any Storage upload authorization. It
-- sends the bytes to the TradeAxis server, which moves the reservation to `validating`, checks the bytes in memory, writes exactly those
-- bytes to a secret, never-reused object key with a one-time write token, reads them back, compares SHA-256 and only then marks the file
-- `ready`. Storage accepts that write only while the row is `validating`, before its deadline, through the plain upload operation, without
-- upsert and with the token whose hash the row holds. Root cause and evidence: docs/backend/security.md "P2H-R".

-- AlterTable
ALTER TABLE "app"."files" ADD COLUMN     "capture_account_id" UUID,
ADD COLUMN     "capture_deal_ticket" TEXT,
ADD COLUMN     "capture_position_id" TEXT,
ADD COLUMN     "capture_side" TEXT,
ADD COLUMN     "capture_symbol" TEXT,
ADD COLUMN     "capture_timeframe" TEXT,
ADD COLUMN     "captured_at" TIMESTAMPTZ(6),
ADD COLUMN     "client_key" TEXT,
ADD COLUMN     "failure_reason" TEXT,
ADD COLUMN     "height" INTEGER,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'upload',
ADD COLUMN     "target_id" UUID,
ADD COLUMN     "upload_deadline" TIMESTAMPTZ(6),
ADD COLUMN     "uploaded_by" UUID,
ADD COLUMN     "validated_at" TIMESTAMPTZ(6),
ADD COLUMN     "width" INTEGER,
ADD COLUMN     "write_token_sha256" TEXT;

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
--
-- Lifecycle (app.files_lifecycle below enforces the transitions):
--   pending     reserved by the server (slot and, for a new certificate, its row); no object can exist: Storage refuses every write.
--   validating  the server holds the bytes and is checking and writing them; only a write carrying this row's one-time token is accepted.
--   ready       content validated, stored bytes read back with the same SHA-256; the only state the app ever shows or signs.
--   rejected    the content was refused; nothing was written.
--   failed      the write, the read-back or the link failed; any object is removed by the purge.
--   expired     a pending reservation was abandoned, or a validation was interrupted (server restart) past its deadline.
--   deleting    unlinked; the object is removed, then the row.
ALTER TABLE "app"."files"
    DROP CONSTRAINT "files_status_check",
    DROP CONSTRAINT "files_object_key_check",
    DROP CONSTRAINT "files_size_check",
    DROP CONSTRAINT "files_sha256_check",
    ADD CONSTRAINT "files_status_check" CHECK (status IN ('pending', 'validating', 'ready', 'rejected', 'failed', 'expired', 'deleting')),
    -- A key of its workspace and purpose ending in a random id that is NOT the file id: the browser knows file ids, never object keys.
    ADD CONSTRAINT "files_object_key_check" CHECK (
        object_key ~ ('^' || workspace_id::text || '/' || purpose || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        AND split_part(object_key, '/', 3) <> id::text),
    ADD CONSTRAINT "files_size_check" CHECK (byte_size BETWEEN 1 AND
        CASE WHEN purpose IN ('strategy', 'profile') THEN 2 * 1048576 ELSE 3 * 1048576 END),
    ADD CONSTRAINT "files_sha256_check" CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    -- A file is shown only after the server validated the bytes and read the stored object back with the same checksum.
    ADD CONSTRAINT "files_ready_check" CHECK (status <> 'ready' OR (sha256 IS NOT NULL AND validated_at IS NOT NULL)),
    -- The write token exists only while validating; its hash is stored, never the token.
    ADD CONSTRAINT "files_write_token_check" CHECK (COALESCE(write_token_sha256 ~ '^[0-9a-f]{64}$', true)
        AND (status = 'validating') = (write_token_sha256 IS NOT NULL)),
    ADD CONSTRAINT "files_validating_check" CHECK (status <> 'validating' OR upload_deadline IS NOT NULL),
    ADD CONSTRAINT "files_failure_reason_check" CHECK (
        COALESCE(failure_reason IN ('content', 'write', 'verify', 'record', 'interrupted', 'abandoned'), true)
        AND (failure_reason IS NULL OR status IN ('rejected', 'failed', 'expired', 'deleting'))),
    ADD CONSTRAINT "files_bucket_check" CHECK (bucket = 'workspace-files'),
    -- Metadata only, never a path: the object key is generated on the server.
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

-- The lifecycle, in the database so no code path (and no future connector) can skip a step. A new row starts pending and unvalidated;
-- identity and key never change; `ready` is reached only from `validating`; validated content never changes once ready; nothing leaves
-- `deleting`. SECURITY INVOKER: it reads only the row being written.
CREATE FUNCTION "app"."files_lifecycle"() RETURNS trigger
    LANGUAGE plpgsql SET search_path = ''
    AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'pending' OR NEW.sha256 IS NOT NULL OR NEW.validated_at IS NOT NULL OR NEW.write_token_sha256 IS NOT NULL THEN
            RAISE EXCEPTION 'a file starts as an unvalidated pending reservation' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    -- workspace_id is left to row level security (which reports a move first) and to files_object_key_check, which ties it to the key.
    IF NEW.id <> OLD.id OR NEW.bucket <> OLD.bucket OR NEW.object_key <> OLD.object_key
       OR NEW.purpose <> OLD.purpose OR NEW.mime <> OLD.mime OR NEW.original_name <> OLD.original_name OR NEW.source <> OLD.source
       OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by OR NEW.target_id IS DISTINCT FROM OLD.target_id THEN
        RAISE EXCEPTION 'a file''s identity and object key never change' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
        (OLD.status = 'pending' AND NEW.status IN ('validating', 'expired', 'deleting'))
        OR (OLD.status = 'validating' AND NEW.status IN ('ready', 'rejected', 'failed', 'expired', 'deleting'))
        OR (OLD.status IN ('ready', 'rejected', 'failed', 'expired') AND NEW.status = 'deleting')) THEN
        RAISE EXCEPTION 'file status cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status <> 'validating' AND (NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.byte_size <> OLD.byte_size
       OR NEW.validated_at IS DISTINCT FROM OLD.validated_at OR NEW.width IS DISTINCT FROM OLD.width OR NEW.height IS DISTINCT FROM OLD.height) THEN
        RAISE EXCEPTION 'validated content is recorded only when validation finishes' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'validating' AND NEW.status = 'validating' AND NEW.write_token_sha256 IS DISTINCT FROM OLD.write_token_sha256 THEN
        RAISE EXCEPTION 'a write token is issued once' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "app"."files_lifecycle"() FROM PUBLIC;
CREATE TRIGGER "files_lifecycle" BEFORE INSERT OR UPDATE ON "app"."files" FOR EACH ROW EXECUTE FUNCTION app.files_lifecycle();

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
-- user owns (user from the verified JWT claims Storage sets), and only as its state allows. Storage tells which API operation runs
-- (`storage.operation`) and passes the request headers (`request.headers`); both are checked, so an operation that is not listed is refused.
--
--   insert  only `validating`, before `upload_deadline`, through the plain upload (`storage.object.upload`), never with x-upsert, and only
--           with the row's one-time write token (header x-tradeaxis-write-token, compared by SHA-256). Signed upload addresses
--           (`storage.object.sign_upload_url`), resumable (TUS) and S3 uploads, copy and move are therefore refused in every state. Storage
--           checks a signed upload token only when it is created and commits every upload as its own superuser, so no upload authorization
--           may ever exist outside this server-held write.
--   select  `ready`: download, signed read addresses and existence checks. `validating`: the server's own write and read-back, with the
--           token only. `rejected`/`failed`/`expired`/`deleting`: existence checks and the reads a delete makes, never content or a signed
--           address. `pending`: nothing (no object can exist).
--   delete  `rejected`/`failed`/`expired`/`deleting` only. A `ready` file is first unlinked by the server in its record's transaction.
-- There is no update policy, so an object is never overwritten or moved.
CREATE SCHEMA "app_storage";
REVOKE ALL ON SCHEMA "app_storage" FROM PUBLIC;

CREATE FUNCTION "app_storage"."object_access"(bucket text, name text, operation text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
    AS $$
DECLARE
    claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    headers jsonb := COALESCE(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
    op text := COALESCE(current_setting('storage.operation', true), '');
    uid uuid;
    token text;
    file record;
    token_ok boolean;
BEGIN
    uid := COALESCE((claims ->> 'sub')::uuid, nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);
    IF uid IS NULL THEN
        RETURN false;
    END IF;
    SELECT f.status, f.write_token_sha256, f.upload_deadline INTO file
    FROM app.files f JOIN app.workspaces w ON w.id = f.workspace_id
    WHERE f.bucket = object_access.bucket AND f.object_key = object_access.name AND w.owner_id = uid;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    token := headers ->> 'x-tradeaxis-write-token';
    token_ok := file.status = 'validating' AND file.upload_deadline > now() AND token IS NOT NULL AND length(token) BETWEEN 32 AND 128
        AND encode(sha256(convert_to(token, 'UTF8')), 'hex') = file.write_token_sha256;
    RETURN CASE operation
        WHEN 'insert' THEN token_ok AND op = 'storage.object.upload' AND lower(COALESCE(headers ->> 'x-upsert', 'false')) = 'false'
        WHEN 'select' THEN CASE
            WHEN file.status = 'ready' THEN op IN ('storage.object.get_authenticated', 'storage.object.sign', 'storage.object.sign_many',
                'storage.object.info_authenticated', 'object.get_authenticated_info', 'object.head_authenticated_info')
            WHEN file.status = 'validating' THEN token_ok AND op IN ('storage.object.upload', 'storage.object.get_authenticated')
            WHEN file.status IN ('rejected', 'failed', 'expired', 'deleting') THEN op IN ('storage.object.delete', 'storage.object.delete_many',
                'storage.object.info_authenticated', 'object.get_authenticated_info', 'object.head_authenticated_info')
            ELSE false END
        WHEN 'delete' THEN file.status IN ('rejected', 'failed', 'expired', 'deleting')
            AND op IN ('storage.object.delete', 'storage.object.delete_many')
        ELSE false END;
END $$;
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
