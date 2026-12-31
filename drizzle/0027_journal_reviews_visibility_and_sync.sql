-- Module 14 Wave 3 — Canonical Journal, Cross-Media Reviews, 3-Level Visibility & External Sync Tables
-- Evolves journal_entries, user_bookmarks (absorbing podcast_bookmarks), user_annotations,
-- user_ratings, and club_quotes. Replaces book_reviews with domain-neutral user_reviews.
-- Creates journal_entry_locators, sync_policies, sync_cursors, sync_conflicts, and
-- minimal anonymized external_sync_tombstones.

-- 1. Evolve journal_entries (standalone nullable subject + 3-level visibility + Work snapshot)
ALTER TABLE "journal_entries"
  ALTER COLUMN "subject_type" DROP NOT NULL,
  ALTER COLUMN "subject_id" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "title" text,
  ADD COLUMN IF NOT EXISTS "edition_label" text,
  ADD COLUMN IF NOT EXISTS "source_app" text,
  ADD COLUMN IF NOT EXISTS "device_id" uuid REFERENCES "devices"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "client_id" text,
  ADD COLUMN IF NOT EXISTS "language" text,
  ADD COLUMN IF NOT EXISTS "native_provenance_json" jsonb,
  ADD COLUMN IF NOT EXISTS "visibility" text NOT NULL DEFAULT 'private',
  ADD COLUMN IF NOT EXISTS "federate_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "spoiler_protected" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "spoiler_boundary_json" jsonb,
  ADD COLUMN IF NOT EXISTS "tags" text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS "provenance" text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS "work_snapshot_json" jsonb,
  ADD COLUMN IF NOT EXISTS "archived_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'journal_entries_subject_pair_check') THEN
    ALTER TABLE "journal_entries"
      ADD CONSTRAINT "journal_entries_subject_pair_check"
      CHECK (("subject_type" IS NULL) = ("subject_id" IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'journal_entries_visibility_check') THEN
    ALTER TABLE "journal_entries"
      ADD CONSTRAINT "journal_entries_visibility_check"
      CHECK ("visibility" IN ('private', 'followers', 'app'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'journal_entries_private_no_federate') THEN
    ALTER TABLE "journal_entries"
      ADD CONSTRAINT "journal_entries_private_no_federate"
      CHECK ("visibility" <> 'private' OR "federate_enabled" = false);
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "journal_entries_user_created_idx"
  ON "journal_entries" ("user_id", "created_at" DESC)
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "journal_entries_visibility_idx"
  ON "journal_entries" ("visibility", "created_at" DESC)
  WHERE "deleted_at" IS NULL AND "visibility" <> 'private';
--> statement-breakpoint
-- 2. Multiple verified / user-confirmed equivalent locators per Journal entry
CREATE TABLE IF NOT EXISTS "journal_entry_locators" (
  "id" uuid PRIMARY KEY,
  "entry_id" uuid NOT NULL REFERENCES "journal_entries"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "manifestation_id" uuid REFERENCES "creative_work_manifestations"("id") ON DELETE SET NULL,
  "representation_id" uuid REFERENCES "representations"("id") ON DELETE SET NULL,
  "locator_json" jsonb NOT NULL,
  "uri_fragment" text,
  "mapping_quality" text NOT NULL
    CHECK ("mapping_quality" IN ('exact', 'verified', 'user_confirmed', 'approximate', 'unavailable')),
  "conversion_strategy" text,
  "source_type" text NOT NULL DEFAULT 'feylore',
  "confirmed_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "confirmed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "journal_entry_locators_entry_idx"
  ON "journal_entry_locators" ("entry_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "journal_entry_locators_entry_rep_unique"
  ON "journal_entry_locators" ("entry_id", "representation_id")
  WHERE "representation_id" IS NOT NULL;
--> statement-breakpoint
-- 3. Evolve user_bookmarks (absorb podcast_bookmarks) & user_annotations & user_ratings & club_quotes
ALTER TABLE "user_bookmarks"
  ADD COLUMN IF NOT EXISTS "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "visibility" text NOT NULL DEFAULT 'private',
  ADD COLUMN IF NOT EXISTS "federate_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "spoiler_protected" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "work_snapshot_json" jsonb;
--> statement-breakpoint
INSERT INTO "user_bookmarks" (
  "id", "user_id", "subject_type", "subject_id", "label", "locator_json", "created_at", "visibility"
)
SELECT
  pb."id",
  pb."user_id",
  'podcast_episode',
  pb."episode_id"::text,
  COALESCE(pb."title", pb."note"),
  jsonb_build_object(
    'href', 'urn:feylore:media',
    'type', 'audio/mp4',
    'title', pb."title",
    'locations', jsonb_build_object(
      'fragments', jsonb_build_array('t=' || pb."position_seconds"::text)
    )
  ),
  pb."created_at",
  'private'
FROM "podcast_bookmarks" pb
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "user_annotations"
  ADD COLUMN IF NOT EXISTS "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "visibility" text NOT NULL DEFAULT 'private',
  ADD COLUMN IF NOT EXISTS "federate_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "spoiler_protected" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "work_snapshot_json" jsonb;
--> statement-breakpoint
ALTER TABLE "user_ratings"
  ADD COLUMN IF NOT EXISTS "visibility" text NOT NULL DEFAULT 'app',
  ADD COLUMN IF NOT EXISTS "federate_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "work_snapshot_json" jsonb;
--> statement-breakpoint
ALTER TABLE "club_quotes"
  ADD COLUMN IF NOT EXISTS "source_journal_entry_id" uuid REFERENCES "journal_entries"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- 4. Domain-neutral cross-media user_reviews (replaces book_reviews; zero cascade to media)
CREATE TABLE IF NOT EXISTS "user_reviews" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'draft'
    CHECK ("status" IN ('draft', 'published')),
  "title" text,
  "summary" text,
  "body" text,
  "recommendation" text,
  "trajectory_json" jsonb,
  "legacy_rubric_snapshot_json" jsonb,
  "external_posts_json" jsonb,
  "visibility" text NOT NULL DEFAULT 'app'
    CHECK ("visibility" IN ('private', 'followers', 'app')),
  "federate_enabled" boolean NOT NULL DEFAULT false,
  "spoiler_protected" boolean NOT NULL DEFAULT false,
  "spoiler_boundary_json" jsonb,
  "work_snapshot_json" jsonb,
  "published_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "user_reviews_private_no_federate"
    CHECK ("visibility" <> 'private' OR "federate_enabled" = false)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_reviews_user_work_unique"
  ON "user_reviews" ("user_id", "work_type", "work_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_reviews_work_visibility_idx"
  ON "user_reviews" ("work_type", "work_id", "visibility", "published_at" DESC)
  WHERE "status" = 'published';
--> statement-breakpoint
INSERT INTO "user_reviews" (
  "id", "user_id", "work_type", "work_id", "status",
  "summary", "body", "recommendation", "trajectory_json",
  "legacy_rubric_snapshot_json", "external_posts_json",
  "visibility", "federate_enabled", "published_at", "created_at", "updated_at"
)
SELECT
  br."id",
  br."user_id",
  'book',
  br."book_id"::text,
  CASE WHEN br."status" = 'completed' THEN 'published' ELSE 'draft' END,
  br."summary",
  br."review",
  br."recommendation"::text,
  br."trajectory",
  jsonb_strip_nulls(jsonb_build_object(
    'suggestedRating', br."suggested_rating",
    'finalRating', br."final_rating",
    'coreValues', br."core_values",
    'genreValues', br."genre_values"
  )),
  br."external_posts",
  'app',
  false,
  br."completed_at",
  br."created_at",
  br."updated_at"
FROM "book_reviews" br
ON CONFLICT ("user_id", "work_type", "work_id") DO NOTHING;
--> statement-breakpoint
-- 5. External Progress Sync Engine tables (policies, cursors, conflicts, minimal tombstones)
CREATE TABLE IF NOT EXISTS "sync_policies" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "adapter_key" text NOT NULL,
  "connection_id" uuid,
  "app_credential_id" uuid,
  "category" text NOT NULL
    CHECK ("category" IN ('progress', 'status', 'occurrences', 'sessions', 'bookmarks', 'annotations', 'journal', 'ratings')),
  "direction" text NOT NULL DEFAULT 'disabled'
    CHECK ("direction" IN ('disabled', 'import_only', 'export_only', 'bidirectional')),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sync_policies_scope_unique"
  ON "sync_policies" ("user_id", "adapter_key", COALESCE("connection_id"::text, "app_credential_id"::text, ''), "category");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sync_cursors" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "adapter_key" text NOT NULL,
  "connection_id" uuid,
  "app_credential_id" uuid,
  "cursor_key" text NOT NULL DEFAULT 'default',
  "cursor_value" text,
  "last_synced_at" timestamptz,
  "last_error" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sync_cursors_scope_unique"
  ON "sync_cursors" ("user_id", "adapter_key", COALESCE("connection_id"::text, "app_credential_id"::text, ''), "cursor_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sync_conflicts" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "adapter_key" text NOT NULL,
  "connection_id" uuid,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "representation_id" uuid REFERENCES "representations"("id") ON DELETE SET NULL,
  "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  "server_snapshot_json" jsonb NOT NULL,
  "external_snapshot_json" jsonb NOT NULL,
  "reason" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open'
    CHECK ("status" IN ('open', 'resolved_server', 'resolved_external', 'kept_both', 'new_occurrence', 'dismissed')),
  "detected_at" timestamptz NOT NULL DEFAULT now(),
  "resolved_at" timestamptz
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sync_conflicts_user_status_idx"
  ON "sync_conflicts" ("user_id", "status", "detected_at" DESC);
--> statement-breakpoint
-- Minimal anonymized deduplication markers only (zero personal text/notes/titles retained on permanent delete)
CREATE TABLE IF NOT EXISTS "external_sync_tombstones" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "record_kind" text NOT NULL
    CHECK ("record_kind" IN ('session', 'occurrence', 'journal_entry', 'progress')),
  "source_type" text NOT NULL,
  "connection_id" uuid,
  "external_record_id" text NOT NULL,
  "dismissed_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "external_sync_tombstones_unique"
  ON "external_sync_tombstones" ("user_id", "record_kind", "source_type", COALESCE("connection_id"::text, ''), "external_record_id");
--> statement-breakpoint
-- 6. Deduplicate legacy user_stat_facts rating source key ('user_ratings' -> 'user_rating')
DELETE FROM "user_stat_facts" f1
WHERE f1."kind" = 'rated'
  AND f1."source" = 'user_ratings'
  AND EXISTS (
    SELECT 1 FROM "user_stat_facts" f2
    WHERE f2."user_id" = f1."user_id"
      AND f2."kind" = 'rated'
      AND f2."source" = 'user_rating'
      AND f2."source_key" = f1."source_key"
  );
--> statement-breakpoint
UPDATE "user_stat_facts"
SET "source" = 'user_rating'
WHERE "kind" = 'rated' AND "source" = 'user_ratings';
