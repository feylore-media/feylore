-- Explicit relationships for collected editions, arcs, follows and catalog gaps.
CREATE TABLE "comic_collection_entries" (
  "id" uuid PRIMARY KEY NOT NULL,
  "collection_comic_id" varchar(6) NOT NULL REFERENCES "comics"("id") ON DELETE CASCADE,
  "collected_comic_id" varchar(6) REFERENCES "comics"("id") ON DELETE CASCADE,
  "series_title" text,
  "issue_number_text" text,
  "coverage_type" text NOT NULL DEFAULT 'full',
  "page_start" integer,
  "page_end" integer,
  "notes" text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "comic_collection_entry_target_check" CHECK ("collected_comic_id" IS NOT NULL OR ("series_title" IS NOT NULL AND "issue_number_text" IS NOT NULL)),
  CONSTRAINT "comic_collection_entry_coverage_check" CHECK ("coverage_type" IN ('full', 'partial', 'excerpt')),
  CONSTRAINT "comic_collection_entry_page_range_check" CHECK (("page_start" IS NULL AND "page_end" IS NULL) OR ("page_start" IS NOT NULL AND "page_end" IS NOT NULL AND "page_start" >= 0 AND "page_end" >= "page_start"))
);
CREATE UNIQUE INDEX "comic_collection_entry_resolved_unique" ON "comic_collection_entries" USING btree ("collection_comic_id", "collected_comic_id") WHERE "collected_comic_id" IS NOT NULL;
CREATE INDEX "comic_collection_entries_order_idx" ON "comic_collection_entries" USING btree ("collection_comic_id", "sort_order");
CREATE INDEX "comic_collection_entries_member_idx" ON "comic_collection_entries" USING btree ("collected_comic_id");

CREATE TABLE "comic_story_arcs" (
  "id" uuid PRIMARY KEY NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "title" text NOT NULL,
  "description" text,
  "start_date" date,
  "end_date" date,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "comic_story_arcs_sort_title_idx" ON "comic_story_arcs" USING btree ("title", "id");

CREATE TABLE "comic_story_arc_members" (
  "story_arc_id" uuid NOT NULL REFERENCES "comic_story_arcs"("id") ON DELETE CASCADE,
  "comic_id" varchar(6) NOT NULL REFERENCES "comics"("id") ON DELETE CASCADE,
  "sort_order" integer NOT NULL DEFAULT 0,
  "notes" text,
  PRIMARY KEY ("story_arc_id", "comic_id")
);
CREATE INDEX "comic_story_arc_members_comic_idx" ON "comic_story_arc_members" USING btree ("comic_id");
CREATE INDEX "comic_story_arc_members_order_idx" ON "comic_story_arc_members" USING btree ("story_arc_id", "sort_order");

CREATE TABLE "comic_series_relationships" (
  "id" uuid PRIMARY KEY NOT NULL,
  "source_series_id" uuid NOT NULL REFERENCES "comic_series"("id") ON DELETE CASCADE,
  "target_series_id" uuid NOT NULL REFERENCES "comic_series"("id") ON DELETE CASCADE,
  "relationship_type" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "comic_series_relationship_type_check" CHECK ("relationship_type" IN ('relaunch', 'sequel', 'spin_off', 'companion')),
  CONSTRAINT "comic_series_relationship_self_check" CHECK ("source_series_id" <> "target_series_id")
);
CREATE UNIQUE INDEX "comic_series_relationship_unique" ON "comic_series_relationships" USING btree ("source_series_id", "target_series_id", "relationship_type");
CREATE INDEX "comic_series_relationship_target_idx" ON "comic_series_relationships" USING btree ("target_series_id");

CREATE TABLE "comic_series_follows" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "series_id" uuid NOT NULL REFERENCES "comic_series"("id") ON DELETE CASCADE,
  "notifications_enabled" boolean NOT NULL DEFAULT true,
  "language_filter" text,
  "translation_group_filter" text,
  "followed_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "series_id")
);
CREATE INDEX "comic_series_follows_user_followed_idx" ON "comic_series_follows" USING btree ("user_id", "followed_at");
CREATE INDEX "comic_series_follows_series_idx" ON "comic_series_follows" USING btree ("series_id");

CREATE TABLE "comic_missing_issues" (
  "id" uuid PRIMARY KEY NOT NULL,
  "series_id" uuid NOT NULL REFERENCES "comic_series"("id") ON DELETE CASCADE,
  "issue_number_text" text NOT NULL,
  "issue_sort_key" text NOT NULL,
  "publication_kind" text NOT NULL DEFAULT 'issue',
  "release_date" date,
  "source" text NOT NULL DEFAULT 'manual',
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "comic_missing_issue_series_number_unique" ON "comic_missing_issues" USING btree ("series_id", "issue_sort_key");
CREATE INDEX "comic_missing_issue_series_order_idx" ON "comic_missing_issues" USING btree ("series_id", "issue_sort_key");

CREATE TABLE "comic_genres" (
  "comic_id" varchar(6) NOT NULL REFERENCES "comics"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  PRIMARY KEY ("comic_id", "name")
);
CREATE INDEX "comic_genres_name_idx" ON "comic_genres" USING btree ("name");
