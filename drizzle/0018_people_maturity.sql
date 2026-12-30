-- People Module Maturity: canonical consolidation, role normalization, external releases, activity, and performance indexes.

ALTER TABLE "person_credits"
  ADD COLUMN IF NOT EXISTS "role_category" text DEFAULT 'contributor' NOT NULL,
  ADD COLUMN IF NOT EXISTS "credit_group" text,
  ADD COLUMN IF NOT EXISTS "department" text,
  ADD COLUMN IF NOT EXISTS "is_principal" boolean DEFAULT false NOT NULL;

ALTER TABLE "user_release_tracks"
  ADD COLUMN IF NOT EXISTS "media_domains" text[],
  ADD COLUMN IF NOT EXISTS "role_categories" text[],
  ADD COLUMN IF NOT EXISTS "show_in_calendar" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "notify_releases" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "notify_events" boolean DEFAULT false NOT NULL;

-- Backfill normalized role_category, credit_group, and is_principal on existing person_credits.
UPDATE "person_credits"
SET
  "role_category" = CASE
    WHEN lower(trim("role")) IN ('author', 'co-author', 'coauthor') THEN
      CASE WHEN lower(trim("role")) = 'author' THEN 'author' ELSE 'co_author' END
    WHEN lower(trim("role")) = 'narrator' THEN 'narrator'
    WHEN lower(trim("role")) = 'illustrator' THEN 'illustrator'
    WHEN lower(trim("role")) = 'translator' THEN 'translator'
    WHEN lower(trim("role")) = 'editor' THEN 'editor'
    WHEN lower(trim("role")) = 'writer' THEN 'writer'
    WHEN lower(trim("role")) = 'penciller' THEN 'penciller'
    WHEN lower(trim("role")) = 'inker' THEN 'inker'
    WHEN lower(trim("role")) = 'colorist' THEN 'colorist'
    WHEN lower(trim("role")) = 'letterer' THEN 'letterer'
    WHEN lower(trim("role")) IN ('coverartist', 'cover artist', 'cover') THEN 'cover_artist'
    WHEN lower(trim("role")) = 'creator' THEN 'creator'
    WHEN lower(trim("role")) = 'artist' AND "target_type" IN ('album', 'track') THEN 'primary_artist'
    WHEN lower(trim("role")) = 'artist' THEN 'artist'
    WHEN lower(trim("role")) = 'performer' THEN 'performer'
    WHEN lower(trim("role")) = 'producer' THEN 'producer'
    WHEN lower(trim("role")) = 'composer' THEN 'composer'
    WHEN lower(trim("role")) = 'director' THEN 'director'
    WHEN lower(trim("role")) IN ('actor', 'cast') THEN 'actor'
    WHEN lower(trim("role")) = 'host' THEN 'host'
    WHEN lower(trim("role")) = 'guest' THEN 'guest'
    ELSE 'contributor'
  END,
  "credit_group" = CASE
    WHEN "target_type" = 'book' THEN 'author_editorial'
    WHEN "target_type" = 'audiobook' THEN 'narration_audio'
    WHEN "target_type" = 'comic' THEN 'comic_creative'
    WHEN "target_type" IN ('album', 'track') THEN 'music_artist'
    WHEN "target_type" = 'podcast' THEN 'podcast_talent'
    ELSE "credit_group"
  END,
  "is_principal" = CASE
    WHEN "target_type" = 'book' AND lower(trim("role")) IN ('author', 'co-author') THEN true
    WHEN "target_type" = 'audiobook' AND lower(trim("role")) IN ('narrator', 'author') THEN true
    WHEN "target_type" = 'comic' AND lower(trim("role")) IN ('writer', 'artist', 'penciller', 'creator') THEN true
    WHEN "target_type" IN ('album', 'track') AND lower(trim("role")) IN ('artist', 'primary_artist', 'vocalist') THEN true
    WHEN "target_type" = 'podcast' AND lower(trim("role")) IN ('host', 'co-host') THEN true
    ELSE false
  END;

-- Consolidate legacy movie_people / movie_credits and tv_people / tv_credits into canonical people + person_credits.
DO $$
DECLARE
  rec RECORD;
  v_people_id varchar(6);
  v_slug text;
  v_role_cat text;
  v_group text;
  v_principal boolean;
BEGIN
  IF to_regclass('public.movie_people') IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _legacy_movie_people_map (
      legacy_id varchar(6) PRIMARY KEY,
      people_id varchar(6) NOT NULL
    ) ON COMMIT DROP;

    FOR rec IN SELECT id, slug, name, sort_name FROM public.movie_people LOOP
      SELECT p.id INTO v_people_id
      FROM public.people p
      WHERE lower(trim(p.name)) = lower(trim(rec.name))
        AND p.entity_type = 'person'
      LIMIT 1;

      IF v_people_id IS NULL THEN
        LOOP
          v_people_id := substr(md5(random()::text || clock_timestamp()::text || rec.id), 1, 6);
          EXIT WHEN NOT EXISTS (SELECT 1 FROM public.people WHERE id = v_people_id);
        END LOOP;

        v_slug := rec.slug;
        IF EXISTS (SELECT 1 FROM public.people WHERE slug = v_slug) THEN
          v_slug := rec.slug || '-' || v_people_id;
        END IF;

        INSERT INTO public.people (id, slug, entity_type, name, sort_name)
        VALUES (v_people_id, v_slug, 'person', rec.name, COALESCE(NULLIF(trim(rec.sort_name), ''), rec.name));
      END IF;

      INSERT INTO _legacy_movie_people_map (legacy_id, people_id)
      VALUES (rec.id, v_people_id)
      ON CONFLICT DO NOTHING;
    END LOOP;

    IF to_regclass('public.movie_credits') IS NOT NULL THEN
      FOR rec IN
        SELECT mc.movie_id, m.people_id, mc.role, mc.character, mc.sort_order
        FROM public.movie_credits mc
        JOIN _legacy_movie_people_map m ON m.legacy_id = mc.person_id
      LOOP
        v_role_cat := CASE
          WHEN lower(trim(rec.role)) LIKE '%voice%' THEN 'voice_actor'
          WHEN lower(trim(rec.role)) IN ('actor', 'cast') THEN 'actor'
          WHEN lower(trim(rec.role)) LIKE '%director%' THEN 'director'
          WHEN lower(trim(rec.role)) LIKE '%writer%' OR lower(trim(rec.role)) IN ('screenplay', 'story') THEN 'writer'
          WHEN lower(trim(rec.role)) LIKE '%producer%' THEN 'producer'
          WHEN lower(trim(rec.role)) LIKE '%composer%' OR lower(trim(rec.role)) = 'music' THEN 'composer'
          ELSE 'crew'
        END;
        v_group := CASE
          WHEN v_role_cat IN ('actor', 'voice_actor') AND COALESCE(rec.sort_order, 0) < 8 THEN 'principal_cast'
          WHEN v_role_cat IN ('actor', 'voice_actor') THEN 'all_cast'
          WHEN v_role_cat = 'director' THEN 'directors_creators'
          WHEN v_role_cat = 'writer' THEN 'writers'
          WHEN v_role_cat = 'producer' THEN 'production'
          WHEN v_role_cat = 'composer' THEN 'music'
          ELSE 'technical_crew'
        END;
        v_principal := (v_group = 'principal_cast') OR (v_role_cat = 'director') OR (v_role_cat = 'writer' AND COALESCE(rec.sort_order, 0) < 5);

        INSERT INTO public.person_credits (
          id, people_id, target_type, target_id, role, role_category, credit_group, is_principal, character, sort_order
        )
        VALUES (
          gen_random_uuid(), rec.people_id, 'movie', rec.movie_id, rec.role, v_role_cat, v_group, v_principal, rec.character, COALESCE(rec.sort_order, 0)
        )
        ON CONFLICT (people_id, target_type, target_id, role) DO NOTHING;
      END LOOP;
    END IF;
  END IF;

  IF to_regclass('public.tv_people') IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _legacy_tv_people_map (
      legacy_id varchar(6) PRIMARY KEY,
      people_id varchar(6) NOT NULL
    ) ON COMMIT DROP;

    FOR rec IN SELECT id, slug, name, sort_name FROM public.tv_people LOOP
      SELECT p.id INTO v_people_id
      FROM public.people p
      WHERE lower(trim(p.name)) = lower(trim(rec.name))
        AND p.entity_type = 'person'
      LIMIT 1;

      IF v_people_id IS NULL THEN
        LOOP
          v_people_id := substr(md5(random()::text || clock_timestamp()::text || rec.id), 1, 6);
          EXIT WHEN NOT EXISTS (SELECT 1 FROM public.people WHERE id = v_people_id);
        END LOOP;

        v_slug := rec.slug;
        IF EXISTS (SELECT 1 FROM public.people WHERE slug = v_slug) THEN
          v_slug := rec.slug || '-' || v_people_id;
        END IF;

        INSERT INTO public.people (id, slug, entity_type, name, sort_name)
        VALUES (v_people_id, v_slug, 'person', rec.name, COALESCE(NULLIF(trim(rec.sort_name), ''), rec.name));
      END IF;

      INSERT INTO _legacy_tv_people_map (legacy_id, people_id)
      VALUES (rec.id, v_people_id)
      ON CONFLICT DO NOTHING;
    END LOOP;

    IF to_regclass('public.tv_credits') IS NOT NULL THEN
      FOR rec IN
        SELECT tc.show_id, m.people_id, tc.role, tc.character, tc.sort_order
        FROM public.tv_credits tc
        JOIN _legacy_tv_people_map m ON m.legacy_id = tc.person_id
      LOOP
        v_role_cat := CASE
          WHEN lower(trim(rec.role)) LIKE '%guest%' THEN 'guest_actor'
          WHEN lower(trim(rec.role)) IN ('actor', 'cast') THEN 'actor'
          WHEN lower(trim(rec.role)) IN ('creator', 'created by', 'showrunner') THEN 'creator'
          WHEN lower(trim(rec.role)) LIKE '%director%' THEN 'director'
          WHEN lower(trim(rec.role)) LIKE '%writer%' OR lower(trim(rec.role)) IN ('teleplay', 'story') THEN 'writer'
          WHEN lower(trim(rec.role)) LIKE '%producer%' THEN 'producer'
          WHEN lower(trim(rec.role)) LIKE '%composer%' OR lower(trim(rec.role)) = 'music' THEN 'composer'
          ELSE 'crew'
        END;
        v_group := CASE
          WHEN v_role_cat = 'actor' AND COALESCE(rec.sort_order, 0) < 8 THEN 'principal_cast'
          WHEN v_role_cat IN ('actor', 'guest_actor') THEN 'all_cast'
          WHEN v_role_cat IN ('director', 'creator') THEN 'directors_creators'
          WHEN v_role_cat = 'writer' THEN 'writers'
          WHEN v_role_cat = 'producer' THEN 'production'
          WHEN v_role_cat = 'composer' THEN 'music'
          ELSE 'technical_crew'
        END;
        v_principal := (v_group = 'principal_cast') OR (v_role_cat IN ('director', 'creator')) OR (v_role_cat = 'writer' AND COALESCE(rec.sort_order, 0) < 5);

        INSERT INTO public.person_credits (
          id, people_id, target_type, target_id, role, role_category, credit_group, is_principal, character, sort_order
        )
        VALUES (
          gen_random_uuid(), rec.people_id, 'tvShow', rec.show_id, rec.role, v_role_cat, v_group, v_principal, rec.character, COALESCE(rec.sort_order, 0)
        )
        ON CONFLICT (people_id, target_type, target_id, role) DO NOTHING;
      END LOOP;
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "movie_credits";
DROP TABLE IF EXISTS "movie_people";
DROP TABLE IF EXISTS "tv_credits";
DROP TABLE IF EXISTS "tv_people";

-- Shared deduplicated external releases and credits
CREATE TABLE IF NOT EXISTS "external_releases" (
  "id" uuid PRIMARY KEY NOT NULL,
  "identity_namespace" text NOT NULL,
  "identity_key" text NOT NULL,
  "media_domain" text NOT NULL,
  "title" text NOT NULL,
  "summary" text,
  "url" text,
  "source_key" text NOT NULL,
  "date_precision" text DEFAULT 'unknown' NOT NULL,
  "release_date" text,
  "release_bucket" text,
  "release_window_label" text,
  "status" text DEFAULT 'tentative' NOT NULL,
  "linked_work_type" text,
  "linked_work_id" text,
  "provenance" jsonb,
  "verified_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "external_release_credits" (
  "id" uuid PRIMARY KEY NOT NULL,
  "external_release_id" uuid NOT NULL REFERENCES "external_releases"("id") ON DELETE CASCADE,
  "people_id" varchar(6) NOT NULL REFERENCES "people"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "role_category" text DEFAULT 'contributor' NOT NULL,
  "credit_group" text,
  "character" text,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "person_activity_sources" (
  "id" uuid PRIMARY KEY NOT NULL,
  "people_id" varchar(6) NOT NULL REFERENCES "people"("id") ON DELETE CASCADE,
  "source_kind" text NOT NULL,
  "label" text,
  "url" text NOT NULL,
  "feed_url" text,
  "etag" text,
  "last_modified" text,
  "refresh_interval_minutes" integer DEFAULT 360 NOT NULL,
  "last_checked_at" timestamp with time zone,
  "last_succeeded_at" timestamp with time zone,
  "next_eligible_at" timestamp with time zone,
  "consecutive_failures" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "enabled" boolean DEFAULT true NOT NULL,
  "provenance" jsonb,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "person_activity_items" (
  "id" uuid PRIMARY KEY NOT NULL,
  "people_id" varchar(6) NOT NULL REFERENCES "people"("id") ON DELETE CASCADE,
  "source_id" uuid REFERENCES "person_activity_sources"("id") ON DELETE SET NULL,
  "activity_type" text NOT NULL,
  "media_domain" text,
  "source_key" text NOT NULL,
  "external_id" text,
  "dedupe_key" text NOT NULL,
  "title" text NOT NULL,
  "summary" text,
  "url" text,
  "location" text,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "date_precision" text DEFAULT 'unknown' NOT NULL,
  "release_date" text,
  "release_bucket" text,
  "release_window_label" text,
  "timezone" text,
  "status" text DEFAULT 'confirmed' NOT NULL,
  "published_at" timestamp with time zone,
  "verified_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "person_enrichment_state" (
  "id" uuid PRIMARY KEY NOT NULL,
  "people_id" varchar(6) NOT NULL REFERENCES "people"("id") ON DELETE CASCADE,
  "category" text NOT NULL,
  "last_checked_at" timestamp with time zone,
  "last_succeeded_at" timestamp with time zone,
  "stale_after_at" timestamp with time zone,
  "last_manual_refresh_at" timestamp with time zone,
  "last_status" text DEFAULT 'idle' NOT NULL,
  "last_error" text
);

CREATE TABLE IF NOT EXISTS "user_person_activity_state" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "activity_item_id" uuid NOT NULL REFERENCES "person_activity_items"("id") ON DELETE CASCADE,
  "added_to_calendar" boolean DEFAULT false NOT NULL,
  "dismissed" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- Indexes
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS "people_created_at_idx" ON "people" ("created_at");
CREATE INDEX IF NOT EXISTS "people_name_lower_idx" ON "people" (lower("name"));
CREATE INDEX IF NOT EXISTS "people_name_trgm_idx" ON "people" USING gin ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "people_sort_name_trgm_idx" ON "people" USING gin ("sort_name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "person_credits_type_group_people_idx" ON "person_credits" ("target_type", "credit_group", "people_id");
CREATE INDEX IF NOT EXISTS "person_credits_type_role_cat_people_idx" ON "person_credits" ("target_type", "role_category", "people_id");
CREATE INDEX IF NOT EXISTS "person_credits_people_type_principal_idx" ON "person_credits" ("people_id", "target_type", "is_principal");
CREATE INDEX IF NOT EXISTS "user_favorites_user_type_created_idx" ON "user_favorites" ("user_id", "subject_type", "created_at");
CREATE INDEX IF NOT EXISTS "user_release_tracks_user_type_created_idx" ON "user_release_tracks" ("user_id", "subject_type", "created_at");

CREATE UNIQUE INDEX IF NOT EXISTS "external_release_identity_unique" ON "external_releases" ("identity_namespace", "identity_key");
CREATE INDEX IF NOT EXISTS "external_releases_domain_bucket_idx" ON "external_releases" ("media_domain", "release_bucket");
CREATE INDEX IF NOT EXISTS "external_releases_linked_work_idx" ON "external_releases" ("linked_work_type", "linked_work_id");

CREATE UNIQUE INDEX IF NOT EXISTS "external_release_credit_unique" ON "external_release_credits" ("external_release_id", "people_id", "role");
CREATE INDEX IF NOT EXISTS "external_release_credits_people_idx" ON "external_release_credits" ("people_id");
CREATE INDEX IF NOT EXISTS "external_release_credits_release_idx" ON "external_release_credits" ("external_release_id");

CREATE INDEX IF NOT EXISTS "person_activity_sources_people_idx" ON "person_activity_sources" ("people_id");
CREATE UNIQUE INDEX IF NOT EXISTS "person_activity_sources_url_unique" ON "person_activity_sources" ("people_id", "url");

CREATE UNIQUE INDEX IF NOT EXISTS "person_activity_item_dedupe_unique" ON "person_activity_items" ("people_id", "source_key", "dedupe_key");
CREATE INDEX IF NOT EXISTS "person_activity_items_people_bucket_idx" ON "person_activity_items" ("people_id", "activity_type", "release_bucket");
CREATE INDEX IF NOT EXISTS "person_activity_items_people_pub_idx" ON "person_activity_items" ("people_id", "published_at");

CREATE UNIQUE INDEX IF NOT EXISTS "person_enrichment_state_unique" ON "person_enrichment_state" ("people_id", "category");
CREATE INDEX IF NOT EXISTS "person_enrichment_state_stale_idx" ON "person_enrichment_state" ("stale_after_at");

CREATE UNIQUE INDEX IF NOT EXISTS "user_person_activity_state_unique" ON "user_person_activity_state" ("user_id", "activity_item_id");
CREATE INDEX IF NOT EXISTS "user_person_activity_state_user_cal_idx" ON "user_person_activity_state" ("user_id", "added_to_calendar");
