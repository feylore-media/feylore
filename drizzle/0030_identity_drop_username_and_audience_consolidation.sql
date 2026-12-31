-- Wave 0C Part 2: Drop legacy username columns & consolidate personal visibility models
-- strictly without broadening visibility ('members'/'friends' -> 'followers', 'public' -> 'app').

ALTER TABLE "users"
  DROP CONSTRAINT IF EXISTS "users_username_unique",
  DROP COLUMN IF EXISTS "username",
  DROP COLUMN IF EXISTS "username_changed_at";

UPDATE "users"
SET "profile_visibility" = CASE "profile_visibility"
  WHEN 'public' THEN 'app'
  WHEN 'members' THEN 'followers'
  WHEN 'friends' THEN 'followers'
  WHEN 'followers' THEN 'followers'
  ELSE 'private'
END;

ALTER TABLE "users"
  ALTER COLUMN "profile_visibility" SET DEFAULT 'app';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_profile_visibility_check'
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_profile_visibility_check"
      CHECK ("profile_visibility" IN ('private', 'followers', 'app'));
  END IF;
END $$;

UPDATE "goals"
SET "visibility" = CASE "visibility"
  WHEN 'public' THEN 'app'
  WHEN 'followers' THEN 'followers'
  ELSE 'private'
END;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'goals_visibility_check'
  ) THEN
    ALTER TABLE "goals"
      ADD CONSTRAINT "goals_visibility_check"
      CHECK ("visibility" IN ('private', 'followers', 'app'));
  END IF;
END $$;

UPDATE "activity_events"
SET "visibility" = CASE "visibility"
  WHEN 'public' THEN 'app'
  WHEN 'friends' THEN 'followers'
  WHEN 'followers' THEN 'followers'
  ELSE 'private'
END;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activity_events_visibility_check'
  ) THEN
    ALTER TABLE "activity_events"
      ADD CONSTRAINT "activity_events_visibility_check"
      CHECK ("visibility" IN ('private', 'followers', 'app'));
  END IF;
END $$;

-- Music playlists visibility & collaborative playlist members
ALTER TABLE "music_playlists"
  ADD COLUMN IF NOT EXISTS "visibility" text NOT NULL DEFAULT 'private';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'music_playlists_visibility_check'
  ) THEN
    ALTER TABLE "music_playlists"
      ADD CONSTRAINT "music_playlists_visibility_check"
      CHECK ("visibility" IN ('private', 'followers', 'app'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "music_playlist_collaborators" (
  "playlist_id" uuid NOT NULL REFERENCES "music_playlists"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "can_edit" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("playlist_id", "user_id")
);
