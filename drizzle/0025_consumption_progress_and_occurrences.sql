-- Module 14 Wave 2 — Canonical Progress, Work Consumption Records & Occurrences
-- Preserves all meaningful user data from reading_progress, user_progress,
-- work_reading_records, reading_occurrences, watch_occurrences, and reading_positions.
-- Zero ON DELETE CASCADE bombs to media/representation/file tables.

ALTER TABLE "user_preferences"
  ADD COLUMN IF NOT EXISTS "timezone" text NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS "session_recording_enabled" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "default_visibility_json" jsonb NOT NULL DEFAULT '{"note":"private","bookmark":"private","highlight":"private","annotation":"private","quote":"private","rating":"app","review":"app","history":"private"}'::jsonb;
--> statement-breakpoint
ALTER TABLE "creative_work_relationships"
  ADD COLUMN IF NOT EXISTS "content_equivalence" text;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'creative_work_relationships_equivalence_check'
  ) THEN
    ALTER TABLE "creative_work_relationships"
      ADD CONSTRAINT "creative_work_relationships_equivalence_check"
      CHECK (
        "content_equivalence" IS NULL
        OR "content_equivalence" IN (
          'unabridged_same_text',
          'abridged',
          'translation',
          'revised_edition',
          'adaptation',
          'unrelated'
        )
      );
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consumption_occurrences" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "occurrence_number" integer NOT NULL DEFAULT 1,
  "is_repeat" boolean NOT NULL DEFAULT false,
  "status" text NOT NULL DEFAULT 'in_progress'
    CHECK ("status" IN ('in_progress', 'paused', 'completed', 'abandoned')),
  "started_at" timestamptz,
  "completed_at" timestamptz,
  "manifestation_id" uuid REFERENCES "creative_work_manifestations"("id") ON DELETE SET NULL,
  "representation_id" uuid REFERENCES "representations"("id") ON DELETE SET NULL,
  "edition_id" uuid REFERENCES "video_editions"("id") ON DELETE SET NULL,
  "edition_label" text,
  "provenance" text NOT NULL DEFAULT 'observed'
    CHECK ("provenance" IN ('observed', 'imported', 'manual', 'corrected')),
  "source_type" text NOT NULL DEFAULT 'feylore',
  "connection_id" uuid,
  "source_record_id" text,
  "notes" text,
  "original_values_json" jsonb,
  "work_snapshot_json" jsonb,
  "dismissed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumption_occurrences_user_work_idx"
  ON "consumption_occurrences" ("user_id", "work_type", "work_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumption_occurrences_user_completed_idx"
  ON "consumption_occurrences" ("user_id", "completed_at" DESC)
  WHERE "completed_at" IS NOT NULL AND "dismissed_at" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consumption_occurrences_source_unique"
  ON "consumption_occurrences" ("user_id", "source_type", COALESCE("connection_id"::text, ''), "source_record_id")
  WHERE "source_record_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "occurrence_work_links" (
  "occurrence_id" uuid NOT NULL REFERENCES "consumption_occurrences"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "role" text NOT NULL DEFAULT 'primary'
    CHECK ("role" IN ('primary', 'equivalent')),
  "linked_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("occurrence_id", "work_type", "work_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "occurrence_work_links_work_idx"
  ON "occurrence_work_links" ("work_type", "work_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "work_consumption_records" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "status" text NOT NULL DEFAULT 'planned'
    CHECK ("status" IN ('planned', 'in_progress', 'paused', 'completed', 'abandoned')),
  "current_occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  "continue_dismissed_at" timestamptz,
  "last_activity_at" timestamptz,
  "work_snapshot_json" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("user_id", "work_type", "work_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_consumption_records_user_status_idx"
  ON "work_consumption_records" ("user_id", "status", "last_activity_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "representation_progress" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "representation_id" uuid REFERENCES "representations"("id") ON DELETE SET NULL,
  "is_fileless_manual" boolean NOT NULL DEFAULT false,
  "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  "locator_json" jsonb NOT NULL,
  "native_provenance_json" jsonb,
  "mapping_quality" text NOT NULL DEFAULT 'exact'
    CHECK ("mapping_quality" IN ('exact', 'verified', 'user_confirmed', 'approximate', 'unavailable')),
  "content_revision" text,
  "version" integer NOT NULL DEFAULT 1,
  "client_updated_at" timestamptz,
  "started_at" timestamptz,
  "completed_at" timestamptz,
  "source_type" text NOT NULL DEFAULT 'feylore',
  "source_app" text,
  "connection_id" uuid,
  "device_id" uuid REFERENCES "devices"("id") ON DELETE SET NULL,
  "client_id" text,
  "last_idempotency_key" text,
  "work_snapshot_json" jsonb,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "representation_progress_user_rep_unique"
  ON "representation_progress" ("user_id", "representation_id")
  WHERE "representation_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "representation_progress_user_work_fileless_unique"
  ON "representation_progress" ("user_id", "work_type", "work_id")
  WHERE "representation_id" IS NULL AND "is_fileless_manual" = true;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "representation_progress_user_work_idx"
  ON "representation_progress" ("user_id", "work_type", "work_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "representation_progress_user_updated_idx"
  ON "representation_progress" ("user_id", "updated_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "occurrence_positions" (
  "id" uuid PRIMARY KEY,
  "occurrence_id" uuid NOT NULL REFERENCES "consumption_occurrences"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "source_type" text NOT NULL,
  "connection_id" uuid,
  "source_key" text NOT NULL,
  "locator_json" jsonb NOT NULL,
  "native_provenance_json" jsonb,
  "mapping_quality" text NOT NULL DEFAULT 'exact'
    CHECK ("mapping_quality" IN ('exact', 'verified', 'user_confirmed', 'approximate', 'unavailable')),
  "manifestation_id" uuid REFERENCES "creative_work_manifestations"("id") ON DELETE SET NULL,
  "representation_id" uuid REFERENCES "representations"("id") ON DELETE SET NULL,
  "observed_at" timestamptz NOT NULL DEFAULT now(),
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "occurrence_positions_source_unique"
  ON "occurrence_positions" ("occurrence_id", "source_type", COALESCE("connection_id"::text, ''), "source_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "occurrence_positions_occurrence_observed_idx"
  ON "occurrence_positions" ("occurrence_id", "observed_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "progress_observations" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "representation_id" uuid REFERENCES "representations"("id") ON DELETE SET NULL,
  "is_fileless_manual" boolean NOT NULL DEFAULT false,
  "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  "source_type" text NOT NULL,
  "source_app" text,
  "connection_id" uuid,
  "device_id" uuid REFERENCES "devices"("id") ON DELETE SET NULL,
  "client_id" text,
  "external_event_id" text,
  "idempotency_key" text,
  "locator_json" jsonb NOT NULL,
  "native_provenance_json" jsonb,
  "mapping_quality" text NOT NULL DEFAULT 'exact'
    CHECK ("mapping_quality" IN ('exact', 'verified', 'user_confirmed', 'approximate', 'unavailable')),
  "client_observed_at" timestamptz,
  "received_at" timestamptz NOT NULL DEFAULT now(),
  "outcome" text NOT NULL
    CHECK ("outcome" IN ('accepted', 'idempotent', 'stale', 'conflicted', 'rejected')),
  "conflict_id" uuid
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "progress_observations_ext_event_unique"
  ON "progress_observations" ("user_id", "source_type", COALESCE("connection_id"::text, ''), "external_event_id")
  WHERE "external_event_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "progress_observations_user_work_idx"
  ON "progress_observations" ("user_id", "work_type", "work_id", "received_at" DESC);
--> statement-breakpoint
-- Backfill 1: reading_occurrences -> consumption_occurrences + occurrence_work_links
INSERT INTO "consumption_occurrences" (
  "id", "user_id", "work_type", "work_id", "occurrence_number", "is_repeat",
  "status", "started_at", "completed_at", "manifestation_id", "representation_id",
  "provenance", "source_type", "source_record_id", "created_at", "updated_at"
)
SELECT
  ro."id",
  ro."user_id",
  ro."work_type",
  ro."work_id",
  ROW_NUMBER() OVER (
    PARTITION BY ro."user_id", ro."work_type", ro."work_id"
    ORDER BY COALESCE(ro."started_at", ro."created_at"), ro."id"
  )::integer,
  ROW_NUMBER() OVER (
    PARTITION BY ro."user_id", ro."work_type", ro."work_id"
    ORDER BY COALESCE(ro."started_at", ro."created_at"), ro."id"
  ) > 1,
  CASE ro."status"
    WHEN 'reading' THEN 'in_progress'
    WHEN 'paused' THEN 'paused'
    WHEN 'completed' THEN 'completed'
    WHEN 'abandoned' THEN 'abandoned'
    ELSE 'in_progress'
  END,
  ro."started_at",
  ro."completed_at",
  ro."manifestation_id",
  ro."representation_id",
  CASE WHEN ro."source_type" IN ('goodreads', 'import', 'letterboxd') THEN 'imported' ELSE 'observed' END,
  ro."source_type",
  ro."source_record_id",
  ro."created_at",
  ro."updated_at"
FROM "reading_occurrences" ro
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- Backfill 2: watch_occurrences -> consumption_occurrences
INSERT INTO "consumption_occurrences" (
  "id", "user_id", "work_type", "work_id", "occurrence_number", "is_repeat",
  "status", "started_at", "completed_at", "edition_id",
  "provenance", "source_type", "source_record_id", "notes", "created_at", "updated_at"
)
SELECT
  wo."id",
  wo."user_id",
  wo."subject_type",
  wo."subject_id",
  ROW_NUMBER() OVER (
    PARTITION BY wo."user_id", wo."subject_type", wo."subject_id"
    ORDER BY wo."watched_at", wo."id"
  )::integer,
  wo."is_rewatch",
  'completed',
  wo."watched_at",
  wo."watched_at",
  wo."edition_id",
  CASE wo."source"
    WHEN 'manual' THEN 'manual'
    WHEN 'import' THEN 'imported'
    ELSE 'observed'
  END,
  'watch_occurrence',
  wo."id"::text,
  wo."notes",
  wo."created_at",
  wo."created_at"
FROM "watch_occurrences" wo
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "occurrence_work_links" ("occurrence_id", "work_type", "work_id", "role", "linked_at")
SELECT co."id", co."work_type", co."work_id", 'primary', co."created_at"
FROM "consumption_occurrences" co
ON CONFLICT ("occurrence_id", "work_type", "work_id") DO NOTHING;
--> statement-breakpoint
-- Backfill 3: work_reading_records -> work_consumption_records
INSERT INTO "work_consumption_records" (
  "id", "user_id", "work_type", "work_id", "status",
  "current_occurrence_id", "last_activity_at", "created_at", "updated_at"
)
SELECT
  wr."id",
  wr."user_id",
  wr."work_type",
  wr."work_id",
  CASE wr."status"
    WHEN 'to_read' THEN 'planned'
    WHEN 'reading' THEN 'in_progress'
    WHEN 'paused' THEN 'paused'
    WHEN 'finished' THEN 'completed'
    WHEN 'abandoned' THEN 'abandoned'
    ELSE 'planned'
  END,
  wr."current_occurrence_id",
  wr."updated_at",
  wr."created_at",
  wr."updated_at"
FROM "work_reading_records" wr
ON CONFLICT ("user_id", "work_type", "work_id") DO NOTHING;
--> statement-breakpoint
-- Backfill 4: canonical reading_progress -> representation_progress (wins over legacy user_progress)
INSERT INTO "representation_progress" (
  "id", "user_id", "work_type", "work_id", "representation_id",
  "locator_json", "mapping_quality", "version", "client_updated_at",
  "started_at", "completed_at", "source_type", "device_id",
  "client_id", "last_idempotency_key", "updated_at"
)
SELECT
  rp."id",
  rp."user_id",
  rp."work_type",
  rp."work_id",
  rp."representation_id",
  rp."locator_json",
  'exact',
  rp."version",
  rp."client_updated_at",
  rp."started_at",
  rp."completed_at",
  COALESCE(rp."completion_source", 'feylore'),
  rp."last_device_id",
  rp."last_client_id",
  rp."last_idempotency_key",
  rp."updated_at"
FROM "reading_progress" rp
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Backfill 5: remaining user_progress rows -> representation_progress
INSERT INTO "representation_progress" (
  "id", "user_id", "work_type", "work_id", "representation_id",
  "locator_json", "mapping_quality", "version", "source_type", "updated_at"
)
SELECT
  up."id",
  up."user_id",
  up."subject_type",
  up."subject_id",
  up."representation_id",
  up."locator_json",
  'exact',
  1,
  'playback',
  up."updated_at"
FROM "user_progress" up
WHERE NOT EXISTS (
  SELECT 1
  FROM "representation_progress" rp
  WHERE rp."user_id" = up."user_id"
    AND (
      (up."representation_id" IS NOT NULL AND rp."representation_id" = up."representation_id")
      OR (up."representation_id" IS NULL AND rp."representation_id" IS NULL AND rp."work_type" = up."subject_type" AND rp."work_id" = up."subject_id")
    )
)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Backfill 6: reading_positions -> occurrence_positions
INSERT INTO "occurrence_positions" (
  "id", "occurrence_id", "work_type", "work_id", "source_type",
  "source_key", "locator_json", "mapping_quality",
  "manifestation_id", "representation_id", "observed_at", "created_at"
)
SELECT
  pos."id",
  pos."occurrence_id",
  co."work_type",
  co."work_id",
  pos."source_type",
  pos."source_key",
  pos."position_json",
  CASE pos."mapping_quality"
    WHEN 'mapped' THEN 'verified'
    WHEN 'independent' THEN 'unavailable'
    ELSE pos."mapping_quality"
  END,
  pos."manifestation_id",
  pos."representation_id",
  pos."observed_at",
  pos."created_at"
FROM "reading_positions" pos
JOIN "consumption_occurrences" co ON co."id" = pos."occurrence_id"
ON CONFLICT DO NOTHING;
