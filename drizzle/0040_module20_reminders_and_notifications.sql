-- Module 20 Wave 20E: Unified User Reminders, Digest State & Calendar Notification Types

CREATE TABLE IF NOT EXISTS "user_reminders" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "target_kind" text NOT NULL,
  "target_id" text NOT NULL,
  "occurrence_key" text NOT NULL DEFAULT '',
  "offset_minutes" integer NOT NULL DEFAULT 60,
  "fire_at" timestamptz NOT NULL,
  "snoozed_until" timestamptz,
  "status" text NOT NULL DEFAULT 'pending',
  "fired_at" timestamptz,
  "dedupe_key" text NOT NULL,
  "title_snapshot" text NOT NULL,
  "href_snapshot" text,
  "metadata_snapshot_json" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "user_reminders_status_check" CHECK ("status" IN ('pending', 'snoozed', 'fired', 'dismissed', 'cancelled')),
  CONSTRAINT "user_reminders_offset_check" CHECK ("offset_minutes" BETWEEN 0 AND 43200)
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_reminders_dedupe_unique_idx"
  ON "user_reminders" ("user_id", "dedupe_key");

CREATE INDEX IF NOT EXISTS "user_reminders_due_idx"
  ON "user_reminders" ((COALESCE("snoozed_until", "fire_at")))
  WHERE "status" IN ('pending', 'snoozed');

CREATE INDEX IF NOT EXISTS "user_reminders_user_status_idx"
  ON "user_reminders" ("user_id", "status", "fire_at");

CREATE TABLE IF NOT EXISTS "user_digest_state" (
  "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "enabled" boolean NOT NULL DEFAULT false,
  "frequency" text NOT NULL DEFAULT 'daily',
  "day_of_week" integer NOT NULL DEFAULT 1,
  "time_local" text NOT NULL DEFAULT '08:00',
  "include_releases" boolean NOT NULL DEFAULT true,
  "include_events" boolean NOT NULL DEFAULT true,
  "include_wishlist" boolean NOT NULL DEFAULT true,
  "last_sent_period_key" text,
  "last_sent_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "user_digest_frequency_check" CHECK ("frequency" IN ('daily', 'weekly')),
  CONSTRAINT "user_digest_dow_check" CHECK ("day_of_week" BETWEEN 0 AND 6)
);

-- Seed Module 20 calendar notification types idempotently
INSERT INTO "notification_types" ("key", "label_key", "description", "category", "default_enabled")
VALUES
  ('calendar.reminder', 'notifications.types.calendarReminder', 'Scheduled reminders for calendar events, club check-ins, goals, and broadcasts.', 'calendar', true),
  ('calendar.release', 'notifications.types.calendarRelease', 'Release-day notifications for followed creators, series, and library items.', 'calendar', true),
  ('calendar.release_change', 'notifications.types.calendarReleaseChange', 'Date changes, postponements, or cancellations for followed and wishlisted releases.', 'calendar', true),
  ('calendar.wishlist_release', 'notifications.types.calendarWishlistRelease', 'Alerts when wishlisted items are releasing soon or available.', 'calendar', true),
  ('calendar.digest', 'notifications.types.calendarDigest', 'Optional daily or weekly summary of your upcoming agenda and releases.', 'calendar', false)
ON CONFLICT ("key") DO NOTHING;
