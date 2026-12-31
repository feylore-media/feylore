-- Wave 0C Part 1: Display-name + 4-digit discriminator + hijack-proof profile_handle_claims,
-- client_app_credentials.client_login, missing indexes, social graph foundations, and dead table cleanup.

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "display_name_normalized" text,
  ADD COLUMN IF NOT EXISTS "discriminator" char(4),
  ADD COLUMN IF NOT EXISTS "profile_handle" text;

CREATE TABLE IF NOT EXISTS "profile_handle_claims" (
  "handle" text PRIMARY KEY,
  "claimant_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "claimed_at" timestamptz NOT NULL DEFAULT now(),
  "retired_at" timestamptz
);

CREATE INDEX IF NOT EXISTS "profile_handle_claims_claimant_idx"
  ON "profile_handle_claims" ("claimant_user_id");

-- Deterministic backfill of display_name_normalized, discriminator, and profile_handle
-- ordered by (created_at, id) so the earliest user claims bare base slugs cleanly.
DO $$
DECLARE
  rec RECORD;
  v_norm text;
  v_base text;
  v_disc char(4);
  v_handle text;
  v_i integer;
BEGIN
  FOR rec IN
    SELECT id, username, display_name
    FROM users
    ORDER BY created_at ASC, id ASC
  LOOP
    v_norm := lower(regexp_replace(trim(COALESCE(NULLIF(trim(rec.display_name), ''), rec.username, 'Member')), '\s+', ' ', 'g'));
    v_base := regexp_replace(regexp_replace(lower(COALESCE(NULLIF(trim(rec.display_name), ''), rec.username, 'member')), '[^a-z0-9]+', '-', 'g'), '^-+|-+$', '', 'g');
    IF v_base = '' THEN
      v_base := 'member';
    END IF;
    v_base := left(v_base, 48);
    IF v_base IN ('admin','api','auth','books','comics','audiobooks','podcasts','music','movies','tv','channels','clubs','shelves','universes','goals','challenges','journal','calendar','people','search','social','settings','notifications','activity','downloads','stats','login','logout','setup','me','u','users','profiles','discover','friends','messages','recommendations','invitations','system','deleted','unknown') THEN
      v_base := v_base || '-u';
    END IF;

    v_disc := NULL;
    FOR v_i IN 1..9999 LOOP
      v_disc := lpad(v_i::text, 4, '0');
      IF NOT EXISTS (
        SELECT 1 FROM users u2
        WHERE u2.id <> rec.id
          AND u2.display_name_normalized = v_norm
          AND u2.discriminator = v_disc
      ) AND NOT EXISTS (
        SELECT 1 FROM profile_handle_claims phc
        WHERE phc.handle = v_base || '-' || v_disc
      ) THEN
        EXIT;
      END IF;
    END LOOP;

    IF NOT EXISTS (SELECT 1 FROM profile_handle_claims WHERE handle = v_base) THEN
      v_handle := v_base;
    ELSE
      v_handle := v_base || '-' || v_disc;
    END IF;

    UPDATE users
    SET
      display_name = COALESCE(NULLIF(trim(rec.display_name), ''), rec.username, 'Member'),
      display_name_normalized = v_norm,
      discriminator = v_disc,
      profile_handle = v_handle
    WHERE id = rec.id;

    INSERT INTO profile_handle_claims (handle, claimant_user_id, is_active)
    VALUES (v_handle, rec.id, true)
    ON CONFLICT (handle) DO NOTHING;
  END LOOP;
END $$;

ALTER TABLE "users"
  ALTER COLUMN "display_name_normalized" SET NOT NULL,
  ALTER COLUMN "discriminator" SET NOT NULL,
  ALTER COLUMN "profile_handle" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "users_display_name_discriminator_uidx"
  ON "users" ("display_name_normalized", "discriminator");

CREATE UNIQUE INDEX IF NOT EXISTS "users_profile_handle_uidx"
  ON "users" ("profile_handle");

CREATE UNIQUE INDEX IF NOT EXISTS "users_email_lower_uidx"
  ON "users" (lower("email"));

-- Preserve external protocol logins on client_app_credentials cleanly
ALTER TABLE "client_app_credentials"
  RENAME COLUMN "username" TO "client_login";

DROP INDEX IF EXISTS "client_app_credentials_type_username_idx";
CREATE INDEX IF NOT EXISTS "client_app_credentials_type_login_idx"
  ON "client_app_credentials" ("client_type", "client_login");

-- Missing indexes & redundant index cleanup
CREATE INDEX IF NOT EXISTS "sessions_user_id_idx" ON "sessions" ("user_id");
CREATE INDEX IF NOT EXISTS "activity_events_actor_created_idx"
  ON "activity_events" ("actor_user_id", "created_at" DESC, "id" DESC);

DROP INDEX IF EXISTS "user_follows_unique";
DROP INDEX IF EXISTS "user_follows_follower_idx";
DROP INDEX IF EXISTS "sessions_token_hash_idx";
DROP INDEX IF EXISTS "oidc_auth_states_state_idx";
DROP INDEX IF EXISTS "club_post_reactions_post_idx";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_follows_not_self_check'
  ) THEN
    ALTER TABLE "user_follows"
      ADD CONSTRAINT "user_follows_not_self_check"
      CHECK ("follower_user_id" <> "followed_user_id");
  END IF;
END $$;

-- Social graph foundation tables (mutes + activity subscriptions)
CREATE TABLE IF NOT EXISTS "user_mutes" (
  "muter_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "muted_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "mute_activity" boolean NOT NULL DEFAULT true,
  "mute_presence" boolean NOT NULL DEFAULT true,
  "mute_notifications" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("muter_user_id", "muted_user_id"),
  CONSTRAINT "user_mutes_not_self_check" CHECK ("muter_user_id" <> "muted_user_id")
);

CREATE INDEX IF NOT EXISTS "user_mutes_muted_idx" ON "user_mutes" ("muted_user_id");

CREATE TABLE IF NOT EXISTS "social_activity_subscriptions" (
  "subscriber_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "target_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "media_domains" text[] NOT NULL DEFAULT ARRAY['books','comics','audiobooks','podcasts','music','movies','tv']::text[],
  "activity_types" text[] NOT NULL DEFAULT ARRAY['review','rating','quote','completion','shelf','recommendation','club','goal','achievement']::text[],
  "notify_enabled" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("subscriber_user_id", "target_user_id"),
  CONSTRAINT "social_activity_subscriptions_not_self_check" CHECK ("subscriber_user_id" <> "target_user_id")
);

-- Drop dead club_content_mentions table
DROP TABLE IF EXISTS "club_content_mentions";
