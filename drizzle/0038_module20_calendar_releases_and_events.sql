-- Module 20 Wave 20A: Indexed Release Projections, Personal Calendar Events, Exceptions, Overrides, Feed Tokens & Stable EPG Keys

CREATE TABLE IF NOT EXISTS "work_release_dates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "manifestation_id" uuid,
  "release_type" text NOT NULL DEFAULT 'primary',
  "region" text NOT NULL DEFAULT '',
  "date_precision" text NOT NULL DEFAULT 'unknown',
  "release_date" text,
  "release_bucket" text,
  "release_window_label" text,
  "status" text NOT NULL DEFAULT 'tentative',
  "previous_release_date" text,
  "previous_release_bucket" text,
  "provider_key" text NOT NULL DEFAULT 'canonical',
  "is_override" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "work_release_dates_unique_idx"
  ON "work_release_dates" ("work_type", "work_id", "release_type", "region");
CREATE INDEX IF NOT EXISTS "work_release_dates_bucket_type_idx"
  ON "work_release_dates" ("release_bucket", "work_type")
  WHERE "release_bucket" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "work_release_dates_work_idx"
  ON "work_release_dates" ("work_type", "work_id");

-- Backfill canonical day/month/year release dates for direct-column media tables
INSERT INTO "work_release_dates" (
  "work_type", "work_id", "release_type", "region", "date_precision",
  "release_date", "release_bucket", "status", "provider_key"
)
SELECT
  'album',
  "id",
  'primary',
  '',
  CASE
    WHEN "release_date" ~ '^\d{4}-\d{2}-\d{2}' THEN 'day'
    WHEN "release_date" ~ '^\d{4}-\d{2}$' THEN 'month'
    WHEN "release_date" ~ '^\d{4}$' THEN 'year'
    ELSE 'unknown'
  END,
  CASE WHEN "release_date" ~ '^\d{4}-\d{2}-\d{2}' THEN substring("release_date" FROM 1 FOR 10) ELSE NULL END,
  CASE
    WHEN "release_date" ~ '^\d{4}-\d{2}-\d{2}' THEN substring("release_date" FROM 1 FOR 10)
    WHEN "release_date" ~ '^\d{4}-\d{2}$' THEN "release_date"
    WHEN "release_date" ~ '^\d{4}$' THEN "release_date"
    ELSE NULL
  END,
  CASE WHEN "release_date" ~ '^\d{4}-\d{2}-\d{2}' THEN 'confirmed' ELSE 'tentative' END,
  'canonical'
FROM "albums"
WHERE "release_date" IS NOT NULL AND trim("release_date") <> ''
ON CONFLICT ("work_type", "work_id", "release_type", "region") DO NOTHING;

INSERT INTO "work_release_dates" (
  "work_type", "work_id", "release_type", "region", "date_precision",
  "release_date", "release_bucket", "status", "provider_key"
)
SELECT
  'movie',
  "id",
  'primary',
  '',
  CASE
    WHEN "release_date" ~ '^\d{4}-\d{2}-\d{2}' THEN 'day'
    WHEN "release_date" ~ '^\d{4}-\d{2}$' THEN 'month'
    WHEN "release_date" ~ '^\d{4}$' THEN 'year'
    ELSE 'unknown'
  END,
  CASE WHEN "release_date" ~ '^\d{4}-\d{2}-\d{2}' THEN substring("release_date" FROM 1 FOR 10) ELSE NULL END,
  CASE
    WHEN "release_date" ~ '^\d{4}-\d{2}-\d{2}' THEN substring("release_date" FROM 1 FOR 10)
    WHEN "release_date" ~ '^\d{4}-\d{2}$' THEN "release_date"
    WHEN "release_date" ~ '^\d{4}$' THEN "release_date"
    ELSE NULL
  END,
  CASE WHEN "release_date" ~ '^\d{4}-\d{2}-\d{2}' THEN 'confirmed' ELSE 'tentative' END,
  'canonical'
FROM "movies"
WHERE "release_date" IS NOT NULL AND trim("release_date") <> ''
ON CONFLICT ("work_type", "work_id", "release_type", "region") DO NOTHING;

INSERT INTO "work_release_dates" (
  "work_type", "work_id", "release_type", "region", "date_precision",
  "release_date", "release_bucket", "status", "provider_key"
)
SELECT
  'show',
  "id",
  'premiere',
  '',
  CASE
    WHEN "premiere_date" ~ '^\d{4}-\d{2}-\d{2}' THEN 'day'
    WHEN "premiere_date" ~ '^\d{4}-\d{2}$' THEN 'month'
    WHEN "premiere_date" ~ '^\d{4}$' THEN 'year'
    ELSE 'unknown'
  END,
  CASE WHEN "premiere_date" ~ '^\d{4}-\d{2}-\d{2}' THEN substring("premiere_date" FROM 1 FOR 10) ELSE NULL END,
  CASE
    WHEN "premiere_date" ~ '^\d{4}-\d{2}-\d{2}' THEN substring("premiere_date" FROM 1 FOR 10)
    WHEN "premiere_date" ~ '^\d{4}-\d{2}$' THEN "premiere_date"
    WHEN "premiere_date" ~ '^\d{4}$' THEN "premiere_date"
    ELSE NULL
  END,
  CASE WHEN "premiere_date" ~ '^\d{4}-\d{2}-\d{2}' THEN 'confirmed' ELSE 'tentative' END,
  'canonical'
FROM "tv_shows"
WHERE "premiere_date" IS NOT NULL AND trim("premiere_date") <> ''
ON CONFLICT ("work_type", "work_id", "release_type", "region") DO NOTHING;

INSERT INTO "work_release_dates" (
  "work_type", "work_id", "release_type", "region", "date_precision",
  "release_date", "release_bucket", "status", "provider_key"
)
SELECT
  'tv_episode',
  "id",
  'episode',
  '',
  CASE
    WHEN "air_date" ~ '^\d{4}-\d{2}-\d{2}' THEN 'day'
    WHEN "air_date" ~ '^\d{4}-\d{2}$' THEN 'month'
    WHEN "air_date" ~ '^\d{4}$' THEN 'year'
    ELSE 'unknown'
  END,
  CASE WHEN "air_date" ~ '^\d{4}-\d{2}-\d{2}' THEN substring("air_date" FROM 1 FOR 10) ELSE NULL END,
  CASE
    WHEN "air_date" ~ '^\d{4}-\d{2}-\d{2}' THEN substring("air_date" FROM 1 FOR 10)
    WHEN "air_date" ~ '^\d{4}-\d{2}$' THEN "air_date"
    WHEN "air_date" ~ '^\d{4}$' THEN "air_date"
    ELSE NULL
  END,
  CASE WHEN "air_date" ~ '^\d{4}-\d{2}-\d{2}' THEN 'confirmed' ELSE 'tentative' END,
  'canonical'
FROM "tv_episodes"
WHERE "air_date" IS NOT NULL AND trim("air_date") <> ''
ON CONFLICT ("work_type", "work_id", "release_type", "region") DO NOTHING;

INSERT INTO "work_release_dates" (
  "work_type", "work_id", "release_type", "region", "date_precision",
  "release_date", "release_bucket", "status", "provider_key"
)
SELECT
  'comic',
  "id",
  'primary',
  '',
  'day',
  to_char("release_date", 'YYYY-MM-DD'),
  to_char("release_date", 'YYYY-MM-DD'),
  'confirmed',
  'canonical'
FROM "comics"
WHERE "release_date" IS NOT NULL
ON CONFLICT ("work_type", "work_id", "release_type", "region") DO NOTHING;

ALTER TABLE "external_releases"
  ADD COLUMN IF NOT EXISTS "release_type" text NOT NULL DEFAULT 'primary',
  ADD COLUMN IF NOT EXISTS "region" text,
  ADD COLUMN IF NOT EXISTS "previous_release_date" text,
  ADD COLUMN IF NOT EXISTS "previous_release_bucket" text,
  ADD COLUMN IF NOT EXISTS "provider_payload_updated_at" timestamptz;

CREATE INDEX IF NOT EXISTS "external_releases_bucket_domain_idx"
  ON "external_releases" ("release_bucket", "media_domain", "status");

CREATE TABLE IF NOT EXISTS "calendar_personal_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "description" text,
  "all_day" boolean NOT NULL DEFAULT false,
  "starts_at" timestamptz NOT NULL,
  "ends_at" timestamptz,
  "all_day_start" text,
  "all_day_end" text,
  "timezone" text NOT NULL DEFAULT 'UTC',
  "recurrence_rule" jsonb,
  "linked_subject_type" text,
  "linked_subject_id" text,
  "color_token" text,
  "status" text NOT NULL DEFAULT 'confirmed',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "calendar_personal_events_user_starts_idx"
  ON "calendar_personal_events" ("user_id", "starts_at");
CREATE INDEX IF NOT EXISTS "calendar_personal_events_user_allday_idx"
  ON "calendar_personal_events" ("user_id", "all_day_start")
  WHERE "all_day" = true;

CREATE TABLE IF NOT EXISTS "calendar_event_exceptions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "event_id" uuid NOT NULL REFERENCES "calendar_personal_events"("id") ON DELETE CASCADE,
  "recurrence_date" text NOT NULL,
  "kind" text NOT NULL,
  "title" text,
  "description" text,
  "all_day" boolean,
  "starts_at" timestamptz,
  "ends_at" timestamptz,
  "all_day_start" text,
  "all_day_end" text,
  "color_token" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "calendar_event_exceptions_unique_idx"
  ON "calendar_event_exceptions" ("event_id", "recurrence_date");

CREATE TABLE IF NOT EXISTS "user_calendar_event_overrides" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "event_key" text NOT NULL,
  "hidden" boolean NOT NULL DEFAULT false,
  "muted_notifications" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "event_key")
);

CREATE TABLE IF NOT EXISTS "calendar_feed_tokens" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "domains" text[],
  "sources" text[],
  "privacy_mode" text NOT NULL DEFAULT 'full',
  "window_past_days" integer NOT NULL DEFAULT 14,
  "window_future_days" integer NOT NULL DEFAULT 180,
  "last_used_at" timestamptz,
  "revoked_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "calendar_feed_tokens_user_idx"
  ON "calendar_feed_tokens" ("user_id");

ALTER TABLE "live_tv_programs"
  ADD COLUMN IF NOT EXISTS "program_key" text;

CREATE INDEX IF NOT EXISTS "live_tv_programs_channel_key_idx"
  ON "live_tv_programs" ("channel_id", "program_key")
  WHERE "program_key" IS NOT NULL;
