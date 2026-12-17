ALTER TABLE "creative_work_manifestations"
  ADD COLUMN IF NOT EXISTS "cover_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "manifestations_cover_file_idx"
  ON "creative_work_manifestations" USING btree ("cover_file_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "creative_work_identifiers" (
  "id" uuid PRIMARY KEY NOT NULL,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "identifier_type" text NOT NULL,
  "value" text NOT NULL,
  "source" text DEFAULT 'manual' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "creative_work_identifiers_unique"
  ON "creative_work_identifiers" USING btree ("subject_type", "subject_id", "identifier_type", "value");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creative_work_identifiers_subject_idx"
  ON "creative_work_identifiers" USING btree ("subject_type", "subject_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creative_work_identifiers_lookup_idx"
  ON "creative_work_identifiers" USING btree ("identifier_type", "value");
--> statement-breakpoint
ALTER TABLE "representations"
  ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active' NOT NULL,
  ADD COLUMN IF NOT EXISTS "removed_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "replaced_by_representation_id" uuid,
  ADD COLUMN IF NOT EXISTS "historical_snapshot_json" jsonb;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'representations_status_check'
  ) THEN
    ALTER TABLE "representations"
      ADD CONSTRAINT "representations_status_check"
      CHECK ("status" IN ('active', 'superseded', 'removed'));
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "representations_status_idx"
  ON "representations" USING btree ("domain_module", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_release_tracks" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_release_tracks_subject_type_check"
    CHECK ("subject_type" IN ('person', 'book_series', 'audiobook_series'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_release_track_unique"
  ON "user_release_tracks" USING btree ("user_id", "subject_type", "subject_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_release_tracks_subject_idx"
  ON "user_release_tracks" USING btree ("subject_type", "subject_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "library_memberships_user_type_added_idx"
  ON "library_memberships" USING btree ("user_id", "target_type", "added_at", "target_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "books_lower_title_id_idx"
  ON "books" USING btree (lower("title"), "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "books_updated_id_idx"
  ON "books" USING btree ("updated_at", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_authors_book_sort_idx"
  ON "book_authors" USING btree ("book_id", "sort_order");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_series_members_series_pos_idx"
  ON "book_series_members" USING btree ("series_id", "position", "book_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_genres_lower_name_book_idx"
  ON "book_genres" USING btree (lower("name"), "book_id");
