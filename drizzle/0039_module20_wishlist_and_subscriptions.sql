-- Module 20 Waves 20C & 20D: Unified Following (`user_release_tracks`) & Dedicated Wishlist Domain

-- 1. Expand user_release_tracks for unified Following across all domains
ALTER TABLE "user_release_tracks"
  DROP CONSTRAINT IF EXISTS "user_release_tracks_subject_type_check";

ALTER TABLE "user_release_tracks"
  ADD COLUMN IF NOT EXISTS "show_in_upcoming" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "release_types" text[],
  ADD COLUMN IF NOT EXISTS "filters_json" jsonb,
  ADD COLUMN IF NOT EXISTS "default_reminder_offset_minutes" integer;

ALTER TABLE "user_release_tracks"
  ADD CONSTRAINT "user_release_tracks_subject_type_check"
  CHECK ("subject_type" IN (
    'person',
    'book_series',
    'audiobook_series',
    'comic_series',
    'tv_show',
    'music_artist',
    'podcast_show',
    'work',
    'universe',
    'shelf',
    'live_tv_channel',
    'feylore_channel',
    'club'
  ));

-- Backfill comic_series_follows into user_release_tracks preserving filters & notifications
INSERT INTO "user_release_tracks" (
  "id",
  "user_id",
  "subject_type",
  "subject_id",
  "show_in_calendar",
  "show_in_upcoming",
  "notify_releases",
  "notify_events",
  "filters_json",
  "created_at"
)
SELECT
  gen_random_uuid(),
  "user_id",
  'comic_series',
  "series_id"::text,
  true,
  true,
  "notifications_enabled",
  false,
  CASE
    WHEN "language_filter" IS NOT NULL OR "translation_group_filter" IS NOT NULL
    THEN jsonb_strip_nulls(jsonb_build_object(
      'language', "language_filter",
      'translationGroup', "translation_group_filter"
    ))
    ELSE NULL
  END,
  "followed_at"
FROM "comic_series_follows"
ON CONFLICT ("user_id", "subject_type", "subject_id") DO NOTHING;

-- 2. Dedicated Wishlist Domain
CREATE TABLE IF NOT EXISTS "wishlists" (
  "id" uuid PRIMARY KEY NOT NULL,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text,
  "is_default" boolean NOT NULL DEFAULT false,
  "visibility" text NOT NULL DEFAULT 'private',
  "club_id" uuid REFERENCES "clubs"("id") ON DELETE SET NULL,
  "share_notes_and_prices" boolean NOT NULL DEFAULT false,
  "federate_enabled" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "wishlists_visibility_check" CHECK ("visibility" IN ('private', 'followers', 'app')),
  CONSTRAINT "wishlists_private_federation_check" CHECK (NOT ("visibility" = 'private' AND "federate_enabled" = true))
);

CREATE UNIQUE INDEX IF NOT EXISTS "wishlists_owner_default_unique"
  ON "wishlists" ("owner_user_id")
  WHERE "is_default" = true;
CREATE INDEX IF NOT EXISTS "wishlists_owner_idx"
  ON "wishlists" ("owner_user_id", "sort_order");

CREATE TABLE IF NOT EXISTS "wishlist_grants" (
  "wishlist_id" uuid NOT NULL REFERENCES "wishlists"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "can_edit" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("wishlist_id", "user_id")
);

CREATE TABLE IF NOT EXISTS "wishlist_items" (
  "id" uuid PRIMARY KEY NOT NULL,
  "wishlist_id" uuid NOT NULL REFERENCES "wishlists"("id") ON DELETE CASCADE,
  "added_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "target_kind" text NOT NULL,
  "subject_type" text,
  "subject_id" text,
  "manifestation_id" uuid,
  "external_release_id" uuid REFERENCES "external_releases"("id") ON DELETE SET NULL,
  "title_snapshot" text NOT NULL,
  "creator_snapshot" text,
  "artwork_file_id" uuid,
  "external_cover_url" text,
  "external_provider" text,
  "external_identifier" text,
  "status" text NOT NULL DEFAULT 'wanted',
  "acquisition_medium" text NOT NULL DEFAULT 'any',
  "desired_format" text,
  "edition_note" text,
  "priority" integer NOT NULL DEFAULT 3,
  "target_price_cents" integer,
  "currency" text,
  "acquisition_url" text,
  "notes" text,
  "expected_release_date" text,
  "expected_release_bucket" text,
  "acquired_at" timestamptz,
  "resolved_physical_copy_id" uuid,
  "resolved_work_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "wishlist_items_target_kind_check" CHECK ("target_kind" IN ('work', 'external_release', 'manual')),
  CONSTRAINT "wishlist_items_status_check" CHECK ("status" IN ('wanted', 'announced', 'preordered', 'ordered', 'acquired', 'no_longer_wanted')),
  CONSTRAINT "wishlist_items_medium_check" CHECK ("acquisition_medium" IN ('any', 'physical', 'digital')),
  CONSTRAINT "wishlist_items_priority_check" CHECK ("priority" BETWEEN 1 AND 5)
);

CREATE INDEX IF NOT EXISTS "wishlist_items_wishlist_status_idx"
  ON "wishlist_items" ("wishlist_id", "status");
CREATE INDEX IF NOT EXISTS "wishlist_items_subject_idx"
  ON "wishlist_items" ("subject_type", "subject_id");
CREATE INDEX IF NOT EXISTS "wishlist_items_ext_release_idx"
  ON "wishlist_items" ("external_release_id");
CREATE INDEX IF NOT EXISTS "wishlist_items_user_status_idx"
  ON "wishlist_items" ("added_by_user_id", "status");

-- Backfill default personal wishlists for users with acquisition_wishlist or comic_discovery_wishes
INSERT INTO "wishlists" ("id", "owner_user_id", "name", "is_default", "visibility")
SELECT
  gen_random_uuid(),
  u.user_id,
  'Wishlist',
  true,
  'private'
FROM (
  SELECT DISTINCT "user_id" FROM "user_planned_items" WHERE "intent" = 'acquisition_wishlist'
  UNION
  SELECT DISTINCT "user_id" FROM "comic_discovery_wishes"
) u
ON CONFLICT DO NOTHING;

-- Backfill user_planned_items(intent = 'acquisition_wishlist')
INSERT INTO "wishlist_items" (
  "id",
  "wishlist_id",
  "added_by_user_id",
  "target_kind",
  "subject_type",
  "subject_id",
  "external_release_id",
  "title_snapshot",
  "status",
  "acquisition_medium",
  "priority",
  "notes",
  "created_at",
  "updated_at"
)
SELECT
  gen_random_uuid(),
  w.id,
  upi.user_id,
  CASE WHEN upi.subject_type = 'external_release' THEN 'external_release' ELSE 'work' END,
  upi.subject_type,
  upi.subject_id,
  CASE WHEN upi.subject_type = 'external_release' AND upi.subject_id ~ '^[0-9a-f-]{36}$' THEN upi.subject_id::uuid ELSE NULL END,
  COALESCE(
    (SELECT title FROM books WHERE id = upi.subject_id AND upi.subject_type = 'book' LIMIT 1),
    (SELECT title FROM movies WHERE id = upi.subject_id AND upi.subject_type = 'movie' LIMIT 1),
    (SELECT title FROM tv_shows WHERE id = upi.subject_id AND upi.subject_type IN ('show', 'tv_show') LIMIT 1),
    (SELECT title FROM comics WHERE id = upi.subject_id AND upi.subject_type = 'comic' LIMIT 1),
    (SELECT title FROM albums WHERE id = upi.subject_id AND upi.subject_type = 'album' LIMIT 1),
    (SELECT title FROM audiobooks WHERE id = upi.subject_id AND upi.subject_type = 'audiobook' LIMIT 1),
    (SELECT title FROM external_releases WHERE id::text = upi.subject_id AND upi.subject_type = 'external_release' LIMIT 1),
    upi.subject_id
  ),
  CASE WHEN upi.subject_type = 'external_release' THEN 'announced' ELSE 'wanted' END,
  'any',
  COALESCE(upi.priority, 3),
  upi.notes,
  upi.added_at,
  upi.added_at
FROM "user_planned_items" upi
JOIN "wishlists" w ON w.owner_user_id = upi.user_id AND w.is_default = true
WHERE upi.intent = 'acquisition_wishlist'
  AND NOT EXISTS (
    SELECT 1 FROM "wishlist_items" wi
    WHERE wi.wishlist_id = w.id
      AND wi.subject_type = upi.subject_type
      AND wi.subject_id = upi.subject_id
  );

-- Backfill comic_discovery_wishes
INSERT INTO "wishlist_items" (
  "id",
  "wishlist_id",
  "added_by_user_id",
  "target_kind",
  "subject_type",
  "subject_id",
  "title_snapshot",
  "external_cover_url",
  "external_provider",
  "external_identifier",
  "status",
  "acquisition_medium",
  "created_at",
  "updated_at"
)
SELECT
  gen_random_uuid(),
  w.id,
  cdw.user_id,
  'external_release',
  'comic_discovery',
  cdw.provider || ':' || cdw.identifier,
  COALESCE(cdw.candidate->>'title', cdw.identifier),
  cdw.candidate->>'coverUrl',
  cdw.provider,
  cdw.identifier,
  'wanted',
  'any',
  now(),
  now()
FROM "comic_discovery_wishes" cdw
JOIN "wishlists" w ON w.owner_user_id = cdw.user_id AND w.is_default = true
WHERE NOT EXISTS (
  SELECT 1 FROM "wishlist_items" wi
  WHERE wi.wishlist_id = w.id
    AND wi.external_provider = cdw.provider
    AND wi.external_identifier = cdw.identifier
);
