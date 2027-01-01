-- Wave S4: Unified comments, reactions, reported-content moderation, recommendations, and unified invitations.

CREATE TABLE "social_comments" (
  "id" uuid PRIMARY KEY NOT NULL,
  "target_type" text NOT NULL,
  "target_id" uuid NOT NULL,
  "parent_comment_id" uuid,
  "author_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "body" text NOT NULL,
  "spoiler_protected" boolean DEFAULT false NOT NULL,
  "edited_at" timestamp with time zone,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX "social_comments_target_idx"
  ON "social_comments" ("target_type", "target_id", "created_at");

CREATE TABLE "social_reactions" (
  "target_type" text NOT NULL,
  "target_id" uuid NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "emoji" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("target_type", "target_id", "user_id", "emoji")
);

CREATE INDEX "social_reactions_target_idx"
  ON "social_reactions" ("target_type", "target_id");

-- Migrate existing Guestbook entries into unified social_comments
INSERT INTO "social_comments" (
  "id", "target_type", "target_id", "parent_comment_id", "author_user_id",
  "body", "spoiler_protected", "edited_at", "deleted_at", "created_at"
)
SELECT
  "id", 'profile', "profile_user_id", NULL, "author_user_id",
  "body", false,
  CASE WHEN "updated_at" > "created_at" THEN "updated_at" ELSE NULL END,
  "deleted_at", "created_at"
FROM "profile_guestbook_entries"
ON CONFLICT DO NOTHING;

-- Migrate club_post_reactions into social_reactions
INSERT INTO "social_reactions" (
  "target_type", "target_id", "user_id", "emoji", "created_at"
)
SELECT
  'club_post', "post_id", "user_id", "reaction", "created_at"
FROM "club_post_reactions"
ON CONFLICT DO NOTHING;

DROP TABLE IF EXISTS "profile_guestbook_entries";
ALTER TABLE "user_profiles" DROP COLUMN IF EXISTS "guestbook_enabled";

CREATE TABLE "content_reports" (
  "id" uuid PRIMARY KEY NOT NULL,
  "reporter_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "target_type" text NOT NULL,
  "target_id" uuid NOT NULL,
  "reason" text NOT NULL,
  "details" text,
  "context_snapshot_json" jsonb,
  "status" text DEFAULT 'open' NOT NULL,
  "reviewed_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "reviewed_at" timestamp with time zone,
  "resolution_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX "content_reports_status_created_idx"
  ON "content_reports" ("status", "created_at" DESC);

CREATE TABLE "moderation_actions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "report_id" uuid REFERENCES "content_reports"("id") ON DELETE SET NULL,
  "moderator_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "target_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "action_type" text NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "social_recommendations" (
  "id" uuid PRIMARY KEY NOT NULL,
  "sender_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "recipient_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "work_type" text,
  "note" text,
  "state" text DEFAULT 'pending' NOT NULL,
  "responded_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX "social_recommendations_recipient_idx"
  ON "social_recommendations" ("recipient_user_id", "state", "created_at" DESC);

CREATE TABLE "social_invitations" (
  "id" uuid PRIMARY KEY NOT NULL,
  "kind" text NOT NULL,
  "target_id" uuid NOT NULL,
  "inviter_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "invitee_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "message" text,
  "state" text DEFAULT 'pending' NOT NULL,
  "expires_at" timestamp with time zone,
  "responded_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX "social_invitations_invitee_idx"
  ON "social_invitations" ("invitee_user_id", "state", "created_at" DESC);
