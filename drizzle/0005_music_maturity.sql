-- Wave 1: Music Module Maturity Schema
-- Establishes explicit Release Groups, Releases/Editions, Discs, Recordings,
-- technical audio + ReplayGain + lyrics metadata, duplicate-safe playlists,
-- physical music holdings reuse, qualifying listening events, and OpenSubsonic
-- per-user client app credentials.

CREATE TABLE IF NOT EXISTS "music_release_groups" (
  "id" varchar(6) PRIMARY KEY NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "slug_status" text NOT NULL DEFAULT 'canonical',
  "title" text NOT NULL,
  "primary_type" text NOT NULL DEFAULT 'album',
  "secondary_types_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "first_release_date" text,
  "description" text,
  "cover_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL,
  "musicbrainz_release_group_id" text UNIQUE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "music_release_groups_id_format" CHECK ("id" ~ '^[a-z0-9]{6}$'),
  CONSTRAINT "music_release_groups_slug_status_check" CHECK ("slug_status" IN ('pending', 'canonical')),
  CONSTRAINT "music_release_groups_primary_type_check" CHECK ("primary_type" IN ('album', 'ep', 'single', 'broadcast', 'other'))
);
--> statement-breakpoint

ALTER TABLE "albums"
  ADD COLUMN IF NOT EXISTS "release_group_id" varchar(6) REFERENCES "music_release_groups"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "release_type" text NOT NULL DEFAULT 'album',
  ADD COLUMN IF NOT EXISTS "secondary_types_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "edition_label" text,
  ADD COLUMN IF NOT EXISTS "release_country" text,
  ADD COLUMN IF NOT EXISTS "record_label" text,
  ADD COLUMN IF NOT EXISTS "catalog_number" text,
  ADD COLUMN IF NOT EXISTS "barcode" text,
  ADD COLUMN IF NOT EXISTS "media_format" text,
  ADD COLUMN IF NOT EXISTS "packaging" text,
  ADD COLUMN IF NOT EXISTS "is_compilation" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "is_various_artists" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "total_discs" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "musicbrainz_release_id" text;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "albums_release_group_idx" ON "albums" ("release_group_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "albums_release_type_idx" ON "albums" ("release_type");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "albums_mb_release_idx" ON "albums" ("musicbrainz_release_id");
--> statement-breakpoint

ALTER TABLE "music_artists"
  ADD COLUMN IF NOT EXISTS "bio" text,
  ADD COLUMN IF NOT EXISTS "country" text,
  ADD COLUMN IF NOT EXISTS "begin_year" integer,
  ADD COLUMN IF NOT EXISTS "end_year" integer,
  ADD COLUMN IF NOT EXISTS "artist_type" text,
  ADD COLUMN IF NOT EXISTS "musicbrainz_artist_id" text,
  ADD COLUMN IF NOT EXISTS "cover_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "music_artists_mb_idx" ON "music_artists" ("musicbrainz_artist_id");
--> statement-breakpoint

ALTER TABLE "album_artists"
  ADD COLUMN IF NOT EXISTS "credit_name" text,
  ADD COLUMN IF NOT EXISTS "join_phrase" text;
--> statement-breakpoint

ALTER TABLE "track_artists"
  ADD COLUMN IF NOT EXISTS "credit_name" text,
  ADD COLUMN IF NOT EXISTS "join_phrase" text;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "music_discs" (
  "id" uuid PRIMARY KEY NOT NULL,
  "album_id" varchar(6) NOT NULL REFERENCES "albums"("id") ON DELETE CASCADE,
  "disc_number" integer NOT NULL,
  "title" text,
  "format" text,
  "track_count" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "music_discs_album_disc_unique" ON "music_discs" ("album_id", "disc_number");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "music_recordings" (
  "id" uuid PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "disambiguation" text,
  "isrc" text,
  "duration_seconds" integer,
  "musicbrainz_recording_id" text UNIQUE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "music_recordings_isrc_idx" ON "music_recordings" ("isrc");
--> statement-breakpoint

ALTER TABLE "music_tracks"
  ADD COLUMN IF NOT EXISTS "disc_id" uuid REFERENCES "music_discs"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "recording_id" uuid REFERENCES "music_recordings"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "artist_credit_text" text,
  ADD COLUMN IF NOT EXISTS "isrc" text,
  ADD COLUMN IF NOT EXISTS "musicbrainz_recording_id" text,
  ADD COLUMN IF NOT EXISTS "replaygain_track_gain_db" double precision,
  ADD COLUMN IF NOT EXISTS "replaygain_track_peak" double precision,
  ADD COLUMN IF NOT EXISTS "replaygain_album_gain_db" double precision,
  ADD COLUMN IF NOT EXISTS "replaygain_album_peak" double precision,
  ADD COLUMN IF NOT EXISTS "lyrics" text,
  ADD COLUMN IF NOT EXISTS "lyrics_synced" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "codec" text,
  ADD COLUMN IF NOT EXISTS "lossless" boolean,
  ADD COLUMN IF NOT EXISTS "sample_rate" integer,
  ADD COLUMN IF NOT EXISTS "bit_depth" integer,
  ADD COLUMN IF NOT EXISTS "bitrate_kbps" integer,
  ADD COLUMN IF NOT EXISTS "channels" integer;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "music_tracks_recording_idx" ON "music_tracks" ("recording_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_tracks_mb_recording_idx" ON "music_tracks" ("musicbrainz_recording_id");
--> statement-breakpoint

-- Allow duplicate track entries in playlists and index by position
DROP INDEX IF EXISTS "music_playlist_track_unique";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_playlist_tracks_position_idx" ON "music_playlist_tracks" ("playlist_id", "position");
--> statement-breakpoint

-- Extend shared physical holdings & copies for music formats (Vinyl, CD, SACD, Cassette, MiniDisc, Box Sets)
ALTER TABLE "physical_holdings" DROP CONSTRAINT IF EXISTS "physical_holdings_work_type_check";
--> statement-breakpoint
ALTER TABLE "physical_holdings"
  ADD CONSTRAINT "physical_holdings_work_type_check"
  CHECK ("work_type" IN ('book', 'movie', 'show', 'movie_collection', 'album', 'release_group'));
--> statement-breakpoint

ALTER TABLE "physical_copies"
  ADD COLUMN IF NOT EXISTS "catalog_number" text,
  ADD COLUMN IF NOT EXISTS "matrix_runout" text,
  ADD COLUMN IF NOT EXISTS "pressing_country" text,
  ADD COLUMN IF NOT EXISTS "pressing_year" integer,
  ADD COLUMN IF NOT EXISTS "rpm" text,
  ADD COLUMN IF NOT EXISTS "color_variant" text;
--> statement-breakpoint

-- Qualifying listening events (feeds goals, stats, history, and personal scrobbling)
CREATE TABLE IF NOT EXISTS "music_listening_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "track_id" uuid REFERENCES "music_tracks"("id") ON DELETE SET NULL,
  "recording_id" uuid REFERENCES "music_recordings"("id") ON DELETE SET NULL,
  "album_id" varchar(6) REFERENCES "albums"("id") ON DELETE SET NULL,
  "listened_seconds" integer NOT NULL,
  "duration_seconds" integer,
  "qualifying" boolean NOT NULL DEFAULT true,
  "source" text NOT NULL DEFAULT 'web',
  "device_id" text,
  "played_at" timestamp with time zone DEFAULT now() NOT NULL,
  "scrobble_state_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "music_listening_events_user_played_idx" ON "music_listening_events" ("user_id", "played_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_listening_events_user_album_idx" ON "music_listening_events" ("user_id", "album_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_listening_events_user_recording_idx" ON "music_listening_events" ("user_id", "recording_id");
--> statement-breakpoint

-- Per-user revocable encrypted client app credentials (OpenSubsonic / external players)
CREATE TABLE IF NOT EXISTS "client_app_credentials" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "client_type" text NOT NULL DEFAULT 'opensubsonic',
  "label" text NOT NULL,
  "username" text NOT NULL,
  "encrypted_secret" text NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "client_app_credentials_user_idx" ON "client_app_credentials" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_app_credentials_lookup_idx" ON "client_app_credentials" ("client_type", "username");
--> statement-breakpoint

-- Enable Music context in Clubs
ALTER TYPE "club_context" ADD VALUE IF NOT EXISTS 'music';
