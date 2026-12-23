-- P2F-R: a journal entry keeps its improvements beside its lessons.
-- Additive only: every existing entry keeps its notes and lessons and gets an empty improvements value. Nothing is copied, moved or
-- deleted. The table-wide grants and the workspace policies of journal_entries already cover the new column.
ALTER TABLE "app"."journal_entries" ADD COLUMN "improvements" TEXT NOT NULL DEFAULT '';
