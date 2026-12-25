-- Podcasts Module Maturity Migration (Waves 1-4)
-- Adds Podcasting 2.0 metadata, private feed isolation, due-time feed sync,
-- server-synced subscription retention, independent episode user state,
-- listening history events, bookmarks, persistent Up Next queue, and podcast clubs.

ALTER TYPE "club_context" ADD VALUE IF NOT EXISTS 'podcast';
--> statement-breakpoint

-- 1. Extend podcast_shows with Podcasting 2.0, episodic/serial, categories, funding, privacy
ALTER TABLE "podcast_shows"
  ADD COLUMN IF NOT EXISTS "podcast_guid" text,
  ADD COLUMN IF NOT EXISTS "show_type" text NOT NULL DEFAULT 'episodic',
  ADD COLUMN IF NOT EXISTS "language" text,
  ADD COLUMN IF NOT EXISTS "explicit" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "categories_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "funding_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "persons_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "website_url" text,
  ADD COLUMN IF NOT EXISTS "is_private" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "is_archived" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "extensions_json" jsonb;
--> statement-breakpoint

-- 2. Extend podcast_feeds with per-user private ownership, encrypted auth, backoff & due-time scheduling
ALTER TABLE "podcast_feeds"
  ADD COLUMN IF NOT EXISTS "owner_user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "auth_type" text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "encrypted_auth_secret" text,
  ADD COLUMN IF NOT EXISTS "refresh_interval_minutes" integer NOT NULL DEFAULT 360,
  ADD COLUMN IF NOT EXISTS "consecutive_failures" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "next_fetch_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "last_http_status" integer,
  ADD COLUMN IF NOT EXISTS "locked" boolean NOT NULL DEFAULT false;
--> statement-breakpoint

-- Replace global unique feed_url with partial uniqueness: shared public feeds deduplicated globally,
-- private feeds isolated per owner_user_id so users never collide or leak private URLs.
ALTER TABLE "podcast_feeds" DROP CONSTRAINT IF EXISTS "podcast_feeds_feed_url_unique";
--> statement-breakpoint
DROP INDEX IF EXISTS "podcast_feeds_feed_url_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "podcast_feeds_public_url_unique"
  ON "podcast_feeds" ("feed_url") WHERE "owner_user_id" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "podcast_feeds_private_owner_url_unique"
  ON "podcast_feeds" ("owner_user_id", "feed_url") WHERE "owner_user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "podcast_feeds_due_idx"
  ON "podcast_feeds" ("next_fetch_at") WHERE "sync_in_progress" = false;
--> statement-breakpoint

-- 3. Extend podcast_episodes with Podcasting 2.0 assets, media storage distinction, live items
ALTER TABLE "podcast_episodes"
  ADD COLUMN IF NOT EXISTS "episode_type" text NOT NULL DEFAULT 'full',
  ADD COLUMN IF NOT EXISTS "media_storage_kind" text NOT NULL DEFAULT 'remote',
  ADD COLUMN IF NOT EXISTS "chapters_url" text,
  ADD COLUMN IF NOT EXISTS "chapters_json" jsonb,
  ADD COLUMN IF NOT EXISTS "transcripts_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "transcript_cues_json" jsonb,
  ADD COLUMN IF NOT EXISTS "transcript_text" text,
  ADD COLUMN IF NOT EXISTS "persons_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "alternate_enclosures_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "funding_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "soundbites_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "live_status" text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "live_start_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "live_end_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "extensions_json" jsonb;
--> statement-breakpoint

-- 4. Extend podcast_subscriptions with server-synced retention & per-show playback preferences
ALTER TABLE "podcast_subscriptions"
  ADD COLUMN IF NOT EXISTS "auto_download_mode" text NOT NULL DEFAULT 'off',
  ADD COLUMN IF NOT EXISTS "keep_latest_count" integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS "delete_after_played" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "auto_queue" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "playback_speed_override" real,
  ADD COLUMN IF NOT EXISTS "custom_sort_order" text;
--> statement-breakpoint

-- 5. Independent per-user episode triage state (inbox/archive/saved/manual completion)
CREATE TABLE IF NOT EXISTS "podcast_episode_user_state" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "episode_id" uuid NOT NULL REFERENCES "podcast_episodes"("id") ON DELETE CASCADE,
  "inbox_status" text NOT NULL DEFAULT 'new',
  "saved" boolean NOT NULL DEFAULT false,
  "manual_completed_at" timestamp with time zone,
  "archived_at" timestamp with time zone,
  "play_count" integer NOT NULL DEFAULT 0,
  "last_played_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "podcast_episode_user_state_pkey" PRIMARY KEY ("user_id", "episode_id"),
  CONSTRAINT "podcast_episode_user_state_status_check"
    CHECK ("inbox_status" IN ('new', 'in_progress', 'played', 'archived'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "podcast_episode_user_state_user_status_idx"
  ON "podcast_episode_user_state" ("user_id", "inbox_status");
--> statement-breakpoint

-- 6. Independent listening history & actual listening duration events (distinct from progress & ownership)
CREATE TABLE IF NOT EXISTS "podcast_listening_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "show_id" varchar(6) NOT NULL REFERENCES "podcast_shows"("id") ON DELETE CASCADE,
  "episode_id" uuid NOT NULL REFERENCES "podcast_episodes"("id") ON DELETE CASCADE,
  "played_at" timestamp with time zone NOT NULL DEFAULT now(),
  "actual_listened_seconds" integer NOT NULL DEFAULT 0,
  "media_position_seconds" integer NOT NULL DEFAULT 0,
  "duration_seconds" integer,
  "completed" boolean NOT NULL DEFAULT false,
  "source" text NOT NULL DEFAULT 'web',
  "action_type" text NOT NULL DEFAULT 'play',
  "client_action_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "podcast_listening_events_user_played_idx"
  ON "podcast_listening_events" ("user_id", "played_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "podcast_listening_events_client_action_unique"
  ON "podcast_listening_events" ("user_id", "client_action_id")
  WHERE "client_action_id" IS NOT NULL;
--> statement-breakpoint

-- 7. Timestamped episode bookmarks
CREATE TABLE IF NOT EXISTS "podcast_bookmarks" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "episode_id" uuid NOT NULL REFERENCES "podcast_episodes"("id") ON DELETE CASCADE,
  "position_seconds" integer NOT NULL,
  "title" text,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "podcast_bookmarks_user_ep_idx"
  ON "podcast_bookmarks" ("user_id", "episode_id", "position_seconds");
--> statement-breakpoint

-- 8. Persistent Podcast Up Next queue (distinct from Music queue)
CREATE TABLE IF NOT EXISTS "podcast_queue_items" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "episode_id" uuid NOT NULL REFERENCES "podcast_episodes"("id") ON DELETE CASCADE,
  "position" integer NOT NULL,
  "added_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "podcast_queue_items_user_pos_idx"
  ON "podcast_queue_items" ("user_id", "position");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "podcast_queue_items_user_ep_unique"
  ON "podcast_queue_items" ("user_id", "episode_id");
