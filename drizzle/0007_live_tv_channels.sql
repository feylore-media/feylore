-- Wave 1-3: Live TV & Feylore Channels Maturity Schema

-- 1. Extend live_tv_playlists for instance/personal isolation, encrypted auth, connection limits, and due-time EPG sync
ALTER TABLE "live_tv_playlists"
  ADD COLUMN IF NOT EXISTS "owner_user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "visibility" text NOT NULL DEFAULT 'instance',
  ADD COLUMN IF NOT EXISTS "auth_type" text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "max_connections" integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS "refresh_interval_minutes" integer NOT NULL DEFAULT 360,
  ADD COLUMN IF NOT EXISTS "etag" text,
  ADD COLUMN IF NOT EXISTS "last_modified" text,
  ADD COLUMN IF NOT EXISTS "epg_etag" text,
  ADD COLUMN IF NOT EXISTS "epg_last_modified" text,
  ADD COLUMN IF NOT EXISTS "consecutive_failures" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "last_http_status" integer,
  ADD COLUMN IF NOT EXISTS "next_fetch_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "auto_discovered_epg_url" text;

ALTER TABLE "live_tv_playlists"
  DROP CONSTRAINT IF EXISTS "live_tv_playlists_visibility_check";
ALTER TABLE "live_tv_playlists"
  ADD CONSTRAINT "live_tv_playlists_visibility_check"
  CHECK ("visibility" IN ('instance', 'personal'));

ALTER TABLE "live_tv_playlists"
  DROP CONSTRAINT IF EXISTS "live_tv_playlists_auth_type_check";
ALTER TABLE "live_tv_playlists"
  ADD CONSTRAINT "live_tv_playlists_auth_type_check"
  CHECK ("auth_type" IN ('none', 'basic', 'bearer', 'header'));

CREATE INDEX IF NOT EXISTS "live_tv_playlists_owner_idx" ON "live_tv_playlists" ("owner_user_id");
CREATE INDEX IF NOT EXISTS "live_tv_playlists_due_idx" ON "live_tv_playlists" ("next_fetch_at");

-- 2. Extend live_tv_channels for channel numbers, radio/audio support, stream format, and catch-up
ALTER TABLE "live_tv_channels"
  ADD COLUMN IF NOT EXISTS "channel_number" integer,
  ADD COLUMN IF NOT EXISTS "tvg_name" text,
  ADD COLUMN IF NOT EXISTS "media_kind" text NOT NULL DEFAULT 'video',
  ADD COLUMN IF NOT EXISTS "stream_format" text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS "catchup_mode" text,
  ADD COLUMN IF NOT EXISTS "catchup_days" integer,
  ADD COLUMN IF NOT EXISTS "catchup_source" text;

ALTER TABLE "live_tv_channels"
  DROP CONSTRAINT IF EXISTS "live_tv_channels_media_kind_check";
ALTER TABLE "live_tv_channels"
  ADD CONSTRAINT "live_tv_channels_media_kind_check"
  CHECK ("media_kind" IN ('video', 'audio'));

CREATE INDEX IF NOT EXISTS "live_tv_channels_group_idx" ON "live_tv_channels" ("playlist_id", "group_title");
CREATE INDEX IF NOT EXISTS "live_tv_channels_media_kind_idx" ON "live_tv_channels" ("media_kind");

-- 3. Extend live_tv_programs for rich EPG metadata & fast guide window lookups
ALTER TABLE "live_tv_programs"
  ADD COLUMN IF NOT EXISTS "category" text,
  ADD COLUMN IF NOT EXISTS "episode_num" text,
  ADD COLUMN IF NOT EXISTS "icon_url" text;

CREATE INDEX IF NOT EXISTS "live_tv_programs_ends_idx" ON "live_tv_programs" ("ends_at");
CREATE INDEX IF NOT EXISTS "live_tv_programs_window_idx" ON "live_tv_programs" ("channel_id", "starts_at", "ends_at");

-- 4. Feylore Channels (user-created programmed linear video, audio/radio, and mixed channels)
CREATE TABLE IF NOT EXISTS "feylore_channels" (
  "id" uuid PRIMARY KEY,
  "slug" text NOT NULL UNIQUE,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "club_id" uuid REFERENCES "clubs"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "callsign" text,
  "channel_number" integer,
  "description" text,
  "visibility" text NOT NULL DEFAULT 'private',
  "channel_kind" text NOT NULL DEFAULT 'video',
  "timezone" text NOT NULL DEFAULT 'UTC',
  "epoch_at" timestamp with time zone NOT NULL DEFAULT now(),
  "current_revision" integer NOT NULL DEFAULT 1,
  "enabled" boolean NOT NULL DEFAULT true,
  "branding_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "chat_settings_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "manual_override_json" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "feylore_channels_visibility_check" CHECK ("visibility" IN ('private', 'shared', 'club', 'instance')),
  CONSTRAINT "feylore_channels_kind_check" CHECK ("channel_kind" IN ('video', 'audio', 'mixed'))
);

CREATE INDEX IF NOT EXISTS "feylore_channels_owner_idx" ON "feylore_channels" ("owner_user_id");
CREATE INDEX IF NOT EXISTS "feylore_channels_visibility_idx" ON "feylore_channels" ("visibility");
CREATE INDEX IF NOT EXISTS "feylore_channels_club_idx" ON "feylore_channels" ("club_id");

CREATE TABLE IF NOT EXISTS "feylore_channel_blocks" (
  "id" uuid PRIMARY KEY,
  "channel_id" uuid NOT NULL REFERENCES "feylore_channels"("id") ON DELETE CASCADE,
  "sort_order" integer NOT NULL DEFAULT 0,
  "name" text NOT NULL,
  "block_kind" text NOT NULL DEFAULT 'rotation',
  "playback_order" text NOT NULL DEFAULT 'sequential',
  "repeat_avoidance_window" integer NOT NULL DEFAULT 2,
  "source_kind" text NOT NULL DEFAULT 'manual_items',
  "source_id" text,
  "manual_items_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "schedule_rule_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "weight" integer NOT NULL DEFAULT 1,
  "is_intermission" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "feylore_channel_blocks_kind_check" CHECK ("block_kind" IN ('rotation', 'fixed_event', 'recurring_slot', 'time_of_day', 'filler')),
  CONSTRAINT "feylore_channel_blocks_order_check" CHECK ("playback_order" IN ('sequential', 'seeded_shuffle', 'weighted')),
  CONSTRAINT "feylore_channel_blocks_source_check" CHECK ("source_kind" IN ('manual_items', 'shelf', 'order', 'playlist', 'show', 'album'))
);

CREATE INDEX IF NOT EXISTS "feylore_channel_blocks_channel_sort_idx" ON "feylore_channel_blocks" ("channel_id", "sort_order");

CREATE TABLE IF NOT EXISTS "feylore_channel_schedule_revisions" (
  "id" uuid PRIMARY KEY,
  "channel_id" uuid NOT NULL REFERENCES "feylore_channels"("id") ON DELETE CASCADE,
  "revision_number" integer NOT NULL,
  "effective_at" timestamp with time zone NOT NULL,
  "epoch_at" timestamp with time zone NOT NULL,
  "timezone" text NOT NULL,
  "seed" text NOT NULL,
  "source_synced_at" timestamp with time zone NOT NULL DEFAULT now(),
  "snapshot_json" jsonb NOT NULL,
  "accessibility_warnings_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "feylore_channel_revisions_unique_idx" ON "feylore_channel_schedule_revisions" ("channel_id", "revision_number");
CREATE INDEX IF NOT EXISTS "feylore_channel_revisions_effective_idx" ON "feylore_channel_schedule_revisions" ("channel_id", "effective_at" DESC);

CREATE TABLE IF NOT EXISTS "feylore_channel_members" (
  "channel_id" uuid NOT NULL REFERENCES "feylore_channels"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" text NOT NULL DEFAULT 'viewer',
  "muted_until" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("channel_id", "user_id"),
  CONSTRAINT "feylore_channel_members_role_check" CHECK ("role" IN ('viewer', 'moderator'))
);

CREATE INDEX IF NOT EXISTS "feylore_channel_members_user_idx" ON "feylore_channel_members" ("user_id");

CREATE TABLE IF NOT EXISTS "feylore_channel_followers" (
  "channel_id" uuid NOT NULL REFERENCES "feylore_channels"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("channel_id", "user_id")
);

CREATE INDEX IF NOT EXISTS "feylore_channel_followers_user_idx" ON "feylore_channel_followers" ("user_id");

CREATE TABLE IF NOT EXISTS "feylore_channel_announcements" (
  "id" uuid PRIMARY KEY,
  "channel_id" uuid NOT NULL REFERENCES "feylore_channels"("id") ON DELETE CASCADE,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "kind" text NOT NULL DEFAULT 'pinned',
  "message" text NOT NULL,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "repeat_interval_minutes" integer,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "feylore_channel_announcements_kind_check" CHECK ("kind" IN ('pinned', 'scheduled', 'repeating', 'ticker'))
);

CREATE INDEX IF NOT EXISTS "feylore_channel_announcements_channel_idx" ON "feylore_channel_announcements" ("channel_id", "active");

CREATE TABLE IF NOT EXISTS "feylore_channel_messages" (
  "id" uuid PRIMARY KEY,
  "channel_id" uuid NOT NULL REFERENCES "feylore_channels"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "body" text NOT NULL,
  "deleted_at" timestamp with time zone,
  "deleted_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "feylore_channel_messages_channel_created_idx" ON "feylore_channel_messages" ("channel_id", "created_at" DESC);

-- 5. Actual authorized live consumption history (non-double-counted)
CREATE TABLE IF NOT EXISTS "live_consumption_events" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "source_type" text NOT NULL,
  "source_id" uuid NOT NULL,
  "underlying_work_type" text,
  "underlying_work_id" text,
  "actual_seconds" integer NOT NULL,
  "media_kind" text NOT NULL DEFAULT 'video',
  "client_session_id" text,
  "occurred_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "live_consumption_source_type_check" CHECK ("source_type" IN ('live_tv_channel', 'feylore_channel')),
  CONSTRAINT "live_consumption_media_kind_check" CHECK ("media_kind" IN ('video', 'audio'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "live_consumption_events_session_unique"
  ON "live_consumption_events" ("user_id", "client_session_id")
  WHERE "client_session_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "live_consumption_events_user_occurred_idx"
  ON "live_consumption_events" ("user_id", "occurred_at" DESC);
