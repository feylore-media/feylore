ALTER TYPE "public"."club_context" ADD VALUE IF NOT EXISTS 'audiobook';
--> statement-breakpoint
ALTER TABLE "clubs"
  ADD COLUMN IF NOT EXISTS "federation_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "federation_authz_revision" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "social_visibility" text NOT NULL DEFAULT 'local',
  ADD COLUMN IF NOT EXISTS "federation_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "federation_authz_revision" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_social_visibility_check'
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_social_visibility_check"
      CHECK ("social_visibility" IN ('private', 'local', 'federated'));
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_blocks" (
  "blocker_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "blocked_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("blocker_user_id", "blocked_user_id"),
  CONSTRAINT "user_blocks_not_self_check" CHECK ("blocker_user_id" <> "blocked_user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_blocks_blocked_idx"
  ON "user_blocks" ("blocked_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_mentions" (
  "id" uuid PRIMARY KEY,
  "source_type" text NOT NULL CHECK ("source_type" IN ('club_topic', 'club_post', 'universe_contribution', 'playback_party_message', 'journal', 'social')),
  "source_id" uuid NOT NULL,
  "context_type" text NOT NULL CHECK ("context_type" IN ('club', 'universe', 'playback_party', 'journal', 'social')),
  "context_id" uuid NOT NULL,
  "author_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "mentioned_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "raw_handle" text NOT NULL,
  "start_offset" integer NOT NULL DEFAULT 0 CHECK ("start_offset" >= 0),
  "end_offset" integer NOT NULL DEFAULT 0 CHECK ("end_offset" >= "start_offset"),
  "remote_instance" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_mentions_source_idx"
  ON "user_mentions" ("source_type", "source_id", "start_offset");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_mentions_mentioned_idx"
  ON "user_mentions" ("mentioned_user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_mentions_context_idx"
  ON "user_mentions" ("context_type", "context_id");
--> statement-breakpoint
INSERT INTO "user_mentions" (
  "id",
  "source_type",
  "source_id",
  "context_type",
  "context_id",
  "author_user_id",
  "mentioned_user_id",
  "raw_handle",
  "start_offset",
  "end_offset",
  "created_at"
)
SELECT
  m."id",
  CASE WHEN m."post_id" IS NOT NULL THEN 'club_post' ELSE 'club_topic' END,
  COALESCE(m."post_id", m."topic_id"),
  'club',
  t."club_id",
  COALESCE(p."author_user_id", t."author_user_id"),
  m."mentioned_user_id",
  '@' || u."username",
  0,
  0,
  m."created_at"
FROM "club_content_mentions" m
LEFT JOIN "club_posts" p ON p."id" = m."post_id"
JOIN "club_topics" t ON t."id" = COALESCE(m."topic_id", p."topic_id")
JOIN "users" u ON u."id" = m."mentioned_user_id"
WHERE COALESCE(m."post_id", m."topic_id") IS NOT NULL
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "playback_parties" (
  "id" uuid PRIMARY KEY,
  "host_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "club_id" uuid REFERENCES "clubs"("id") ON DELETE CASCADE,
  "club_read_id" uuid REFERENCES "club_reads"("id") ON DELETE SET NULL,
  "club_occurrence_id" uuid REFERENCES "club_schedule_occurrences"("id") ON DELETE SET NULL,
  "media_kind" text NOT NULL CHECK ("media_kind" IN ('video', 'audio')),
  "work_subject_type" text NOT NULL,
  "work_subject_id" text NOT NULL,
  "title" text NOT NULL,
  "status" text NOT NULL DEFAULT 'scheduled' CHECK ("status" IN ('scheduled', 'active', 'ended', 'cancelled')),
  "scheduled_start_at" timestamptz,
  "started_at" timestamptz,
  "ended_at" timestamptz,
  "cancelled_at" timestamptz,
  "playback_state" text NOT NULL DEFAULT 'paused' CHECK ("playback_state" IN ('playing', 'paused')),
  "position_seconds" double precision NOT NULL DEFAULT 0 CHECK ("position_seconds" >= 0),
  "playback_rate" double precision NOT NULL DEFAULT 1 CHECK ("playback_rate" > 0 AND "playback_rate" <= 4),
  "state_updated_at" timestamptz NOT NULL DEFAULT now(),
  "sync_revision" integer NOT NULL DEFAULT 1,
  "reminder_sent_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playback_parties_club_status_idx"
  ON "playback_parties" ("club_id", "status", "scheduled_start_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playback_parties_reminder_idx"
  ON "playback_parties" ("status", "scheduled_start_at")
  WHERE "status" = 'scheduled' AND "reminder_sent_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playback_parties_host_status_idx"
  ON "playback_parties" ("host_user_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "playback_party_participants" (
  "party_id" uuid NOT NULL REFERENCES "playback_parties"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" text NOT NULL DEFAULT 'participant' CHECK ("role" IN ('host', 'cohost', 'participant')),
  "rsvp_status" text NOT NULL DEFAULT 'invited' CHECK ("rsvp_status" IN ('invited', 'going', 'maybe', 'declined')),
  "joined_at" timestamptz,
  "left_at" timestamptz,
  "last_seen_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("party_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playback_party_participants_user_idx"
  ON "playback_party_participants" ("user_id", "rsvp_status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "playback_party_messages" (
  "id" uuid PRIMARY KEY,
  "party_id" uuid NOT NULL REFERENCES "playback_parties"("id") ON DELETE CASCADE,
  "author_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "body" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "playback_party_messages_party_idx"
  ON "playback_party_messages" ("party_id", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clubs_visibility_updated_idx"
  ON "clubs" ("visibility", "updated_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "club_reads_club_status_start_idx"
  ON "club_reads" ("club_id", "status", "start_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "club_reads_club_status_end_idx"
  ON "club_reads" ("club_id", "status", "target_end_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "club_schedule_occurrences_club_status_sched_idx"
  ON "club_schedule_occurrences" ("club_id", "status", "scheduled_at", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "club_selection_rounds_club_phase_deadlines_idx"
  ON "club_selection_rounds" ("club_id", "phase", "nomination_ends_at", "voting_ends_at");
