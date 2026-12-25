ALTER TABLE "physical_holdings" DROP CONSTRAINT IF EXISTS "physical_holdings_work_id_books_id_fk";
--> statement-breakpoint
ALTER TABLE "physical_holdings" DROP CONSTRAINT IF EXISTS "physical_holdings_work_type_check";
--> statement-breakpoint
ALTER TABLE "physical_holdings" ADD CONSTRAINT "physical_holdings_work_type_check" CHECK ("physical_holdings"."work_type" IN ('book', 'movie', 'show', 'movie_collection'));
--> statement-breakpoint
ALTER TABLE "physical_copies" ADD COLUMN IF NOT EXISTS "region_code" text;
--> statement-breakpoint
ALTER TABLE "physical_copies" ADD COLUMN IF NOT EXISTS "upc_ean" text;
--> statement-breakpoint
ALTER TABLE "physical_copies" ADD COLUMN IF NOT EXISTS "box_set_title" text;
--> statement-breakpoint
ALTER TABLE "movies" ADD COLUMN IF NOT EXISTS "tagline" text;
--> statement-breakpoint
ALTER TABLE "movies" ADD COLUMN IF NOT EXISTS "original_title" text;
--> statement-breakpoint
ALTER TABLE "movies" ADD COLUMN IF NOT EXISTS "original_language" text;
--> statement-breakpoint
ALTER TABLE "movies" ADD COLUMN IF NOT EXISTS "status" text;
--> statement-breakpoint
ALTER TABLE "movies" ADD COLUMN IF NOT EXISTS "backdrop_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "tv_shows" ADD COLUMN IF NOT EXISTS "status" text;
--> statement-breakpoint
ALTER TABLE "tv_shows" ADD COLUMN IF NOT EXISTS "network" text;
--> statement-breakpoint
ALTER TABLE "tv_shows" ADD COLUMN IF NOT EXISTS "air_day_of_week" text;
--> statement-breakpoint
ALTER TABLE "tv_shows" ADD COLUMN IF NOT EXISTS "air_time" text;
--> statement-breakpoint
ALTER TABLE "tv_shows" ADD COLUMN IF NOT EXISTS "runtime_minutes" integer;
--> statement-breakpoint
ALTER TABLE "tv_shows" ADD COLUMN IF NOT EXISTS "backdrop_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD COLUMN IF NOT EXISTS "end_episode_number" integer;
--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD COLUMN IF NOT EXISTS "part_number" integer;
--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD COLUMN IF NOT EXISTS "part_count" integer;
--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD COLUMN IF NOT EXISTS "episode_type" text NOT NULL DEFAULT 'standard';
--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD COLUMN IF NOT EXISTS "airs_before_season" integer;
--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD COLUMN IF NOT EXISTS "airs_before_episode" integer;
--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD COLUMN IF NOT EXISTS "airs_after_season" integer;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_editions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "work_type" text NOT NULL,
  "work_id" varchar(6) NOT NULL,
  "expression_id" uuid NOT NULL REFERENCES "creative_work_expressions"("id") ON DELETE CASCADE,
  "edition_kind" text NOT NULL DEFAULT 'theatrical',
  "title" text NOT NULL,
  "runtime_seconds" integer,
  "release_year" integer,
  "notes" text,
  "is_default" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "video_editions_work_type_check" CHECK ("work_type" IN ('movie', 'tv_episode'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_editions_work_idx" ON "video_editions" ("work_type", "work_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "video_editions_expression_unique" ON "video_editions" ("expression_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_extras" (
  "id" uuid PRIMARY KEY NOT NULL,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "edition_id" uuid REFERENCES "video_editions"("id") ON DELETE SET NULL,
  "extra_kind" text NOT NULL DEFAULT 'featurette',
  "title" text NOT NULL,
  "description" text,
  "runtime_seconds" integer,
  "file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL,
  "external_url" text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "video_extras_work_type_check" CHECK ("work_type" IN ('movie', 'show', 'tv_season', 'tv_episode'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_extras_work_idx" ON "video_extras" ("work_type", "work_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_extras_edition_idx" ON "video_extras" ("edition_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tv_episode_orders" (
  "id" uuid PRIMARY KEY NOT NULL,
  "show_id" varchar(6) NOT NULL REFERENCES "tv_shows"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "order_kind" text NOT NULL DEFAULT 'custom',
  "provider" text,
  "external_order_id" text,
  "description" text,
  "is_default" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tv_episode_orders_show_slug_unique" ON "tv_episode_orders" ("show_id", "slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tv_episode_orders_show_idx" ON "tv_episode_orders" ("show_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tv_episode_order_entries" (
  "id" uuid PRIMARY KEY NOT NULL,
  "order_id" uuid NOT NULL REFERENCES "tv_episode_orders"("id") ON DELETE CASCADE,
  "episode_id" varchar(6) NOT NULL REFERENCES "tv_episodes"("id") ON DELETE CASCADE,
  "group_number" integer NOT NULL DEFAULT 1,
  "group_title" text,
  "position" integer NOT NULL,
  "absolute_position" integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tv_episode_order_entry_unique" ON "tv_episode_order_entries" ("order_id", "episode_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tv_episode_order_entries_order_idx" ON "tv_episode_order_entries" ("order_id", "group_number", "position");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_planned_items" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "intent" text NOT NULL DEFAULT 'planned',
  "priority" integer,
  "notes" text,
  "added_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_planned_items_intent_check" CHECK ("intent" IN ('planned', 'acquisition_wishlist'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_planned_item_unique" ON "user_planned_items" ("user_id", "subject_type", "subject_id", "intent");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_planned_items_user_intent_idx" ON "user_planned_items" ("user_id", "intent", "added_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watch_occurrences" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_type" text NOT NULL,
  "subject_id" varchar(6) NOT NULL,
  "edition_id" uuid REFERENCES "video_editions"("id") ON DELETE SET NULL,
  "watched_at" timestamp with time zone DEFAULT now() NOT NULL,
  "is_rewatch" boolean NOT NULL DEFAULT false,
  "source" text NOT NULL DEFAULT 'playback',
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "watch_occurrences_subject_type_check" CHECK ("subject_type" IN ('movie', 'tv_episode')),
  CONSTRAINT "watch_occurrences_source_check" CHECK ("source" IN ('playback', 'manual', 'import', 'sync'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watch_occurrences_user_subject_idx" ON "watch_occurrences" ("user_id", "subject_type", "subject_id", "watched_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watch_occurrences_user_watched_idx" ON "watch_occurrences" ("user_id", "watched_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_markers" (
  "id" uuid PRIMARY KEY NOT NULL,
  "subject_type" text NOT NULL,
  "subject_id" varchar(6) NOT NULL,
  "representation_id" uuid REFERENCES "representations"("id") ON DELETE CASCADE,
  "marker_type" text NOT NULL,
  "label" text,
  "start_seconds" real NOT NULL,
  "end_seconds" real NOT NULL,
  "source" text NOT NULL DEFAULT 'manual',
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "video_markers_subject_type_check" CHECK ("subject_type" IN ('movie', 'tv_episode')),
  CONSTRAINT "video_markers_type_check" CHECK ("marker_type" IN ('intro', 'recap', 'credits', 'post_credits', 'chapter')),
  CONSTRAINT "video_markers_range_check" CHECK ("start_seconds" >= 0 AND "end_seconds" > "start_seconds")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_markers_subject_idx" ON "video_markers" ("subject_type", "subject_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_markers_rep_idx" ON "video_markers" ("representation_id");
