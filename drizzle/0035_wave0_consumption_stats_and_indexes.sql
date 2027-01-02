-- Wave 0 foundation migration:
-- 1. Separate consumption_sessions.domain_metadata_json from original_values_json.
-- 2. Preserve any unique legacy completions/plays from user_stat_facts into canonical tables, then retire user_stat_facts (D-1).
-- 3. Normalize legacy user_ratings.subject_type = 'show' to canonical 'tv_show'.
-- 4. Make challenges.creator_user_id nullable with ON DELETE SET NULL so shared/club challenges survive creator deletion.
-- 5. Add missing composite and partial indexes for multi-year consumption, ratings, goals, and challenges performance.

ALTER TABLE "consumption_sessions"
  ADD COLUMN IF NOT EXISTS "domain_metadata_json" jsonb;
--> statement-breakpoint
UPDATE "consumption_sessions"
SET
  "domain_metadata_json" = "original_values_json",
  "original_values_json" = null
WHERE "domain_metadata_json" IS NULL
  AND "original_values_json" IS NOT NULL
  AND "media_type" IN ('music', 'podcasts', 'live_tv')
  AND (
    "original_values_json" ? 'albumId'
    OR "original_values_json" ? 'trackId'
    OR "original_values_json" ? 'showId'
    OR "original_values_json" ? 'mediaKind'
    OR "original_values_json" ? 'underlyingWorkId'
  );
--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('public.user_stat_facts') IS NOT NULL THEN
    -- Preserve legacy completed facts missing from canonical consumption_occurrences and representation_progress
    INSERT INTO "consumption_occurrences" (
      "id",
      "user_id",
      "work_type",
      "work_id",
      "occurrence_number",
      "is_repeat",
      "status",
      "completed_at",
      "provenance",
      "source_type",
      "source_record_id",
      "work_snapshot_json",
      "created_at",
      "updated_at"
    )
    SELECT
      gen_random_uuid(),
      f."user_id",
      CASE WHEN f."subject_type" = 'show' THEN 'tv_show' ELSE f."subject_type" END,
      f."subject_id",
      1,
      false,
      'completed',
      f."occurred_at",
      'imported',
      'stats_migration',
      f."id"::text,
      f."snapshot",
      f."created_at",
      f."occurred_at"
    FROM "user_stat_facts" AS f
    WHERE f."kind" = 'completed'
      AND NOT EXISTS (
        SELECT 1
        FROM "consumption_occurrences" AS co
        WHERE co."user_id" = f."user_id"
          AND co."work_type" = CASE WHEN f."subject_type" = 'show' THEN 'tv_show' ELSE f."subject_type" END
          AND co."work_id" = f."subject_id"
      )
      AND NOT EXISTS (
        SELECT 1
        FROM "representation_progress" AS rp
        WHERE rp."user_id" = f."user_id"
          AND rp."work_type" = CASE WHEN f."subject_type" = 'show' THEN 'tv_show' ELSE f."subject_type" END
          AND rp."work_id" = f."subject_id"
          AND rp."completed_at" IS NOT NULL
      );

    -- Preserve legacy play facts missing from canonical consumption_sessions
    INSERT INTO "consumption_sessions" (
      "id",
      "user_id",
      "media_type",
      "work_type",
      "work_id",
      "status",
      "started_at",
      "ended_at",
      "interval_precision",
      "completed_during_session",
      "source_type",
      "external_record_id",
      "provenance",
      "visibility",
      "work_snapshot_json",
      "created_at",
      "updated_at"
    )
    SELECT
      gen_random_uuid(),
      f."user_id",
      f."media_type",
      CASE WHEN f."subject_type" = 'show' THEN 'tv_show' ELSE f."subject_type" END,
      f."subject_id",
      'ended',
      f."occurred_at",
      f."occurred_at",
      'unknown',
      true,
      'stats_migration',
      f."id"::text,
      'imported',
      CASE
        WHEN f."visibility" IN ('private', 'followers', 'app') THEN f."visibility"
        WHEN f."visibility" = 'public' THEN 'app'
        ELSE 'private'
      END,
      f."snapshot",
      f."created_at",
      f."occurred_at"
    FROM "user_stat_facts" AS f
    WHERE f."kind" = 'play'
      AND NOT EXISTS (
        SELECT 1
        FROM "consumption_sessions" AS cs
        WHERE cs."user_id" = f."user_id"
          AND cs."work_type" = CASE WHEN f."subject_type" = 'show' THEN 'tv_show' ELSE f."subject_type" END
          AND cs."work_id" = f."subject_id"
          AND abs(extract(EPOCH FROM (cs."started_at" - f."occurred_at"))) <= 300
      );
  END IF;
END $$;
--> statement-breakpoint
DELETE FROM "user_ratings" AS legacy
WHERE legacy."subject_type" = 'show'
  AND EXISTS (
    SELECT 1
    FROM "user_ratings" AS canonical
    WHERE canonical."user_id" = legacy."user_id"
      AND canonical."subject_type" = 'tv_show'
      AND canonical."subject_id" = legacy."subject_id"
  );
--> statement-breakpoint
UPDATE "user_ratings"
SET "subject_type" = 'tv_show'
WHERE "subject_type" = 'show';
--> statement-breakpoint
-- squawk-ignore ban-drop-table
DROP TABLE IF EXISTS "user_stat_facts";
--> statement-breakpoint
ALTER TABLE "challenges"
  ALTER COLUMN "creator_user_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "challenges"
  DROP CONSTRAINT IF EXISTS "challenges_creator_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "challenges"
  ADD CONSTRAINT "challenges_creator_user_id_users_id_fk"
  FOREIGN KEY ("creator_user_id") REFERENCES "users"("id") ON DELETE SET NULL NOT VALID;
--> statement-breakpoint
ALTER TABLE "challenges"
  VALIDATE CONSTRAINT "challenges_creator_user_id_users_id_fk";
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "consumption_sessions_user_ended_idx"
  ON "consumption_sessions" ("user_id", "ended_at" DESC);
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "consumption_sessions_user_media_active_idx"
  ON "consumption_sessions" ("user_id", "media_type", "started_at" DESC)
  WHERE "dismissed_at" IS NULL AND "merged_into_session_id" IS NULL;
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "consumption_occurrences_user_work_completed_idx"
  ON "consumption_occurrences" ("user_id", "work_type", "completed_at" DESC)
  WHERE "completed_at" IS NOT NULL AND "dismissed_at" IS NULL;
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "user_ratings_subject_idx"
  ON "user_ratings" ("subject_type", "subject_id");
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "user_ratings_user_updated_idx"
  ON "user_ratings" ("user_id", "updated_at" DESC);
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "goals_user_archived_idx"
  ON "goals" ("user_id", "archived_at");
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "goal_participants_user_idx"
  ON "goal_participants" ("user_id");
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "challenge_participants_user_state_idx"
  ON "challenge_participants" ("user_id", "state");
--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation
CREATE INDEX IF NOT EXISTS "challenges_state_ends_idx"
  ON "challenges" ("state", "ends_at");
