-- Migration 0028: Drop obsolete legacy progress, occurrence, session, history, and book-only review tables.
-- Re-point journal_entries.occurrence_id FK to canonical consumption_occurrences first.

ALTER TABLE "journal_entries"
  DROP CONSTRAINT IF EXISTS "journal_entries_occurrence_id_reading_occurrences_id_fk";
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'journal_entries_occurrence_id_consumption_occurrences_id_fk'
  ) THEN
    ALTER TABLE "journal_entries"
      ADD CONSTRAINT "journal_entries_occurrence_id_consumption_occurrences_id_fk"
      FOREIGN KEY ("occurrence_id") REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL;
  END IF;
END $$;
--> statement-breakpoint
DROP TABLE IF EXISTS "reading_positions" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "work_reading_records" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "reading_occurrences" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "reading_progress_events" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "reading_progress" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "reading_activity" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "reading_sessions" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "user_history" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "user_progress" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "watch_occurrences" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "podcast_listening_events" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "podcast_bookmarks" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "music_listening_events" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "live_consumption_events" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "book_reviews" CASCADE;
