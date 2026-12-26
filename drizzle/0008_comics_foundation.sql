-- Comics Work, publication series, and representation-scoped scan corrections.
ALTER TYPE "club_context" ADD VALUE IF NOT EXISTS 'comics';
ALTER TYPE "library_content_type" ADD VALUE IF NOT EXISTS 'comics';

ALTER TABLE "physical_holdings"
  DROP CONSTRAINT IF EXISTS "physical_holdings_work_type_check";
ALTER TABLE "physical_holdings"
  ADD CONSTRAINT "physical_holdings_work_type_check"
  CHECK ("work_type" IN ('book', 'comic', 'comic_series', 'movie', 'show', 'movie_collection', 'album', 'release_group'));

CREATE TABLE "comic_series" (
  "id" uuid PRIMARY KEY NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "title" text NOT NULL,
  "sort_title" text NOT NULL,
  "publisher" text,
  "imprint" text,
  "start_year" integer,
  "end_year" integer,
  "status" text NOT NULL DEFAULT 'unknown',
  "publication_tradition" text NOT NULL DEFAULT 'western',
  "default_reading_direction" text NOT NULL DEFAULT 'ltr',
  "expected_issue_count" integer,
  "cover_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL,
  "age_rating" text,
  "language" text,
  "description" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "comic_series_status_check" CHECK ("status" IN ('ongoing', 'completed', 'hiatus', 'discontinued', 'unknown')),
  CONSTRAINT "comic_series_tradition_check" CHECK ("publication_tradition" IN ('western', 'manga', 'european', 'indie', 'webcomic', 'graphic_novel')),
  CONSTRAINT "comic_series_direction_check" CHECK ("default_reading_direction" IN ('ltr', 'rtl'))
);
CREATE INDEX "comic_series_sort_title_idx" ON "comic_series" USING btree ("sort_title", "id");

CREATE TABLE "comics" (
  "id" varchar(6) PRIMARY KEY NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "title" text NOT NULL,
  "sort_title" text NOT NULL,
  "description" text,
  "series_id" uuid REFERENCES "comic_series"("id") ON DELETE SET NULL,
  "publication_kind" text NOT NULL DEFAULT 'issue',
  "issue_number_text" text,
  "issue_sort_key" text,
  "volume_number" text,
  "manual_order_index" integer,
  "cover_date" date,
  "release_date" date,
  "reading_direction" text NOT NULL DEFAULT 'inherit',
  "is_collected_edition" boolean NOT NULL DEFAULT false,
  "cover_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL,
  "publisher" text,
  "imprint" text,
  "age_rating" text,
  "language" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "comics_id_format" CHECK ("id" ~ '^[a-z0-9]{6}$'),
  CONSTRAINT "comics_publication_kind_check" CHECK ("publication_kind" IN ('issue', 'annual', 'special', 'one_shot', 'graphic_novel', 'trade_paperback', 'hardcover', 'omnibus', 'tankobon', 'volume', 'chapter')),
  CONSTRAINT "comics_reading_direction_check" CHECK ("reading_direction" IN ('inherit', 'ltr', 'rtl'))
);
CREATE INDEX "comics_series_order_idx" ON "comics" USING btree ("series_id", "issue_sort_key", "id");
CREATE INDEX "comics_lower_title_id_idx" ON "comics" USING btree (lower("title"), "id");

CREATE TABLE "comic_representation_details" (
  "representation_id" uuid PRIMARY KEY NOT NULL REFERENCES "representations"("id") ON DELETE CASCADE,
  "page_count" integer,
  "excluded_page_indices" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "manual_cover_page_index" integer,
  "content_revision" text,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "comic_representation_page_count_check" CHECK ("page_count" IS NULL OR "page_count" >= 0),
  CONSTRAINT "comic_representation_cover_index_check" CHECK ("manual_cover_page_index" IS NULL OR "manual_cover_page_index" >= 0)
);

CREATE TABLE "comic_external_sources" (
  "id" uuid PRIMARY KEY NOT NULL,
  "comic_id" varchar(6) NOT NULL REFERENCES "comics"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "external_id" text,
  "url" text NOT NULL,
  "language" text,
  "translation_group" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "comic_external_source_identity_unique" ON "comic_external_sources" USING btree ("provider", "external_id");
CREATE INDEX "comic_external_source_comic_idx" ON "comic_external_sources" USING btree ("comic_id");
