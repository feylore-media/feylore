-- Module 14 Wave 2 — Canonical Consumption Sessions, Compact Intervals & Activity Indexes
-- Preserves all meaningful session/activity data from reading_sessions, reading_activity,
-- podcast_listening_events, music_listening_events, and live_consumption_events.

CREATE INDEX IF NOT EXISTS "activity_events_actor_created_idx"
  ON "activity_events" ("actor_user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_events_subject_created_idx"
  ON "activity_events" ("subject_type", "subject_id", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consumption_sessions" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "media_type" text NOT NULL
    CHECK ("media_type" IN ('books', 'comics', 'audiobooks', 'movies', 'tv', 'music', 'podcasts', 'live_tv')),
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  "manifestation_id" uuid REFERENCES "creative_work_manifestations"("id") ON DELETE SET NULL,
  "representation_id" uuid REFERENCES "representations"("id") ON DELETE SET NULL,
  "edition_id" uuid REFERENCES "video_editions"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'ended'
    CHECK ("status" IN ('pending', 'qualified', 'ended', 'manual')),
  "started_at" timestamptz NOT NULL,
  "ended_at" timestamptz,
  "elapsed_seconds" integer,
  "active_duration_seconds" integer,
  "content_duration_consumed_seconds" integer,
  "unique_content_seconds" integer,
  "interval_precision" text NOT NULL DEFAULT 'unknown'
    CHECK ("interval_precision" IN ('exact_intervals', 'aggregate_only', 'unknown')),
  "starting_locator_json" jsonb,
  "ending_locator_json" jsonb,
  "starting_progress" double precision,
  "ending_progress" double precision,
  "progress_delta" double precision,
  "completed_during_session" boolean NOT NULL DEFAULT false,
  "source_type" text NOT NULL DEFAULT 'feylore',
  "source_app" text,
  "connection_id" uuid,
  "device_id" uuid REFERENCES "devices"("id") ON DELETE SET NULL,
  "client_id" text,
  "external_record_id" text,
  "scrobble_state_json" jsonb,
  "provenance" text NOT NULL DEFAULT 'observed'
    CHECK ("provenance" IN ('observed', 'imported', 'manual', 'corrected')),
  "original_values_json" jsonb,
  "notes" text,
  "visibility" text NOT NULL DEFAULT 'private'
    CHECK ("visibility" IN ('private', 'followers', 'app')),
  "federate_enabled" boolean NOT NULL DEFAULT false,
  "dismissed_at" timestamptz,
  "dismissed_reason" text,
  "merged_into_session_id" uuid REFERENCES "consumption_sessions"("id") ON DELETE SET NULL,
  "split_from_session_id" uuid REFERENCES "consumption_sessions"("id") ON DELETE SET NULL,
  "last_heartbeat_at" timestamptz,
  "last_heartbeat_idempotency_key" text,
  "work_snapshot_json" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "consumption_sessions_private_no_federate"
    CHECK ("visibility" <> 'private' OR "federate_enabled" = false)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumption_sessions_user_started_idx"
  ON "consumption_sessions" ("user_id", "started_at" DESC)
  WHERE "merged_into_session_id" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumption_sessions_user_media_started_idx"
  ON "consumption_sessions" ("user_id", "media_type", "started_at" DESC)
  WHERE "dismissed_at" IS NULL AND "merged_into_session_id" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumption_sessions_user_work_idx"
  ON "consumption_sessions" ("user_id", "work_type", "work_id", "started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumption_sessions_user_occurrence_idx"
  ON "consumption_sessions" ("user_id", "occurrence_id", "started_at" DESC)
  WHERE "occurrence_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consumption_sessions_external_unique"
  ON "consumption_sessions" ("user_id", "source_type", COALESCE("connection_id"::text, ''), "external_record_id")
  WHERE "external_record_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consumption_session_intervals" (
  "id" uuid PRIMARY KEY,
  "session_id" uuid NOT NULL REFERENCES "consumption_sessions"("id") ON DELETE CASCADE,
  "started_at" timestamptz NOT NULL,
  "ended_at" timestamptz NOT NULL,
  "active_seconds" integer NOT NULL CHECK ("active_seconds" >= 0),
  "content_seconds" integer NOT NULL CHECK ("content_seconds" >= 0),
  "playback_speed" double precision NOT NULL DEFAULT 1.0 CHECK ("playback_speed" > 0),
  "start_progress" double precision,
  "end_progress" double precision,
  "start_content_seconds" double precision,
  "end_content_seconds" double precision,
  "idempotency_key" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumption_session_intervals_session_idx"
  ON "consumption_session_intervals" ("session_id", "started_at" ASC);
--> statement-breakpoint
-- Backfill 1: reading_sessions -> consumption_sessions
INSERT INTO "consumption_sessions" (
  "id", "user_id", "media_type", "work_type", "work_id",
  "manifestation_id", "representation_id", "status",
  "started_at", "ended_at", "elapsed_seconds", "active_duration_seconds",
  "content_duration_consumed_seconds", "interval_precision",
  "starting_locator_json", "ending_locator_json",
  "source_type", "device_id", "client_id",
  "provenance", "last_heartbeat_at", "last_heartbeat_idempotency_key",
  "created_at", "updated_at"
)
SELECT
  rs."id",
  rs."user_id",
  CASE COALESCE(e."work_type", rp."work_type", 'book')
    WHEN 'comic' THEN 'comics'
    WHEN 'audiobook' THEN 'audiobooks'
    ELSE 'books'
  END,
  COALESCE(e."work_type", rp."work_type", 'book'),
  COALESCE(e."work_id", rp."work_id", rs."representation_id"::text),
  r."manifestation_id",
  rs."representation_id",
  CASE rs."status"
    WHEN 'pending' THEN 'pending'
    WHEN 'qualified' THEN 'qualified'
    ELSE 'ended'
  END,
  rs."started_at",
  rs."ended_at",
  CASE WHEN rs."ended_at" IS NOT NULL THEN GREATEST(0, EXTRACT(EPOCH FROM (rs."ended_at" - rs."started_at"))::integer) ELSE NULL END,
  rs."active_duration",
  rs."active_duration",
  CASE WHEN EXISTS (SELECT 1 FROM "reading_activity" ra WHERE ra."session_id" = rs."id") THEN 'exact_intervals' ELSE 'aggregate_only' END,
  rs."starting_locator_json",
  rs."ending_locator_json",
  'feylore',
  rs."device_id",
  rs."client_id",
  'observed',
  rs."last_heartbeat_at",
  rs."last_heartbeat_idempotency_key",
  rs."started_at",
  COALESCE(rs."ended_at", rs."started_at")
FROM "reading_sessions" rs
LEFT JOIN "representations" r ON r."id" = rs."representation_id"
LEFT JOIN "creative_work_manifestations" m ON m."id" = r."manifestation_id"
LEFT JOIN "creative_work_expressions" e ON e."id" = m."expression_id"
LEFT JOIN "reading_progress" rp ON rp."user_id" = rs."user_id" AND rp."representation_id" = rs."representation_id"
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- Backfill 2: reading_activity -> consumption_session_intervals
INSERT INTO "consumption_session_intervals" (
  "id", "session_id", "started_at", "ended_at",
  "active_seconds", "content_seconds", "playback_speed",
  "idempotency_key", "created_at"
)
SELECT
  ra."id",
  ra."session_id",
  ra."started_at",
  ra."started_at" + make_interval(secs => GREATEST(0, ra."duration")),
  GREATEST(0, ra."duration"),
  GREATEST(0, ra."duration"),
  1.0,
  ra."idempotency_key",
  ra."started_at"
FROM "reading_activity" ra
WHERE ra."session_id" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "consumption_sessions" cs WHERE cs."id" = ra."session_id")
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- Backfill 3: podcast_listening_events -> consumption_sessions
INSERT INTO "consumption_sessions" (
  "id", "user_id", "media_type", "work_type", "work_id",
  "status", "started_at", "ended_at",
  "active_duration_seconds", "content_duration_consumed_seconds",
  "interval_precision", "completed_during_session",
  "source_type", "external_record_id", "provenance", "created_at", "updated_at"
)
SELECT
  pe."id",
  pe."user_id",
  'podcasts',
  'podcast_episode',
  pe."episode_id"::text,
  'ended',
  pe."played_at",
  pe."played_at",
  CASE WHEN pe."actual_listened_seconds" IS NOT NULL AND pe."actual_listened_seconds" > 0 THEN pe."actual_listened_seconds" ELSE NULL END,
  CASE WHEN pe."actual_listened_seconds" IS NOT NULL AND pe."actual_listened_seconds" > 0 THEN pe."actual_listened_seconds" ELSE NULL END,
  CASE WHEN pe."actual_listened_seconds" IS NOT NULL AND pe."actual_listened_seconds" > 0 THEN 'aggregate_only' ELSE 'unknown' END,
  pe."completed",
  COALESCE(pe."source", 'web'),
  COALESCE(pe."client_action_id", 'podcast_event:' || pe."id"::text),
  'observed',
  pe."created_at",
  pe."created_at"
FROM "podcast_listening_events" pe
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Backfill 4: music_listening_events -> consumption_sessions
INSERT INTO "consumption_sessions" (
  "id", "user_id", "media_type", "work_type", "work_id",
  "status", "started_at", "ended_at",
  "active_duration_seconds", "content_duration_consumed_seconds",
  "interval_precision", "completed_during_session",
  "source_type", "external_record_id", "scrobble_state_json",
  "provenance", "created_at", "updated_at"
)
SELECT
  me."id",
  me."user_id",
  'music',
  CASE WHEN me."track_id" IS NOT NULL THEN 'track' ELSE 'album' END,
  COALESCE(me."track_id"::text, me."album_id"::text, me."id"::text),
  'ended',
  me."played_at",
  me."played_at",
  CASE WHEN me."listened_seconds" IS NOT NULL AND me."listened_seconds" > 0 THEN me."listened_seconds" ELSE NULL END,
  CASE WHEN me."listened_seconds" IS NOT NULL AND me."listened_seconds" > 0 THEN me."listened_seconds" ELSE NULL END,
  CASE WHEN me."listened_seconds" IS NOT NULL AND me."listened_seconds" > 0 THEN 'aggregate_only' ELSE 'unknown' END,
  me."qualifying",
  COALESCE(me."source", 'web'),
  'music_event:' || me."id"::text,
  me."scrobble_state_json",
  'observed',
  me."created_at",
  me."created_at"
FROM "music_listening_events" me
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Backfill 5: live_consumption_events -> consumption_sessions
INSERT INTO "consumption_sessions" (
  "id", "user_id", "media_type", "work_type", "work_id",
  "status", "started_at", "ended_at",
  "active_duration_seconds", "content_duration_consumed_seconds",
  "interval_precision", "source_type", "external_record_id",
  "provenance", "created_at", "updated_at"
)
SELECT
  le."id",
  le."user_id",
  'live_tv',
  COALESCE(le."underlying_work_type", le."source_type"),
  COALESCE(le."underlying_work_id", le."source_id"::text),
  'ended',
  le."occurred_at",
  le."occurred_at",
  CASE WHEN le."actual_seconds" > 0 THEN le."actual_seconds" ELSE NULL END,
  CASE WHEN le."actual_seconds" > 0 THEN le."actual_seconds" ELSE NULL END,
  CASE WHEN le."actual_seconds" > 0 THEN 'aggregate_only' ELSE 'unknown' END,
  'live_tv',
  COALESCE(le."client_session_id", 'live_event:' || le."id"::text),
  'observed',
  le."occurred_at",
  le."occurred_at"
FROM "live_consumption_events" le
ON CONFLICT DO NOTHING;
