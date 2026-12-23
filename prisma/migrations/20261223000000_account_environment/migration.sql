-- P2D-R: a persistent Demo/Real classification and the Free Trial stage of an evaluation.
-- Adds two columns and their checks. Existing accounts become 'real' with no stage; no row is rewritten or removed
-- (a constant default is stored in the catalog only).

-- AlterTable
ALTER TABLE "app"."accounts" ADD COLUMN "environment" TEXT NOT NULL DEFAULT 'real',
ADD COLUMN "stage" TEXT;

-- A demo account's results never count in real portfolio totals. A Free Trial is a demo evaluation.
ALTER TABLE "app"."accounts"
    ADD CONSTRAINT "accounts_environment_check" CHECK (environment IN ('real', 'demo')),
    ADD CONSTRAINT "accounts_stage_check" CHECK (stage IS NULL OR (stage = 'Free Trial' AND type = 'Prop Evaluation' AND environment = 'demo'));
