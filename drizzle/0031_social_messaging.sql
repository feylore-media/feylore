-- Wave S3: Direct & group messaging, polls, reactions, preferences, and conversation-to-experience links.

CREATE TABLE "conversations" (
  "id" uuid PRIMARY KEY NOT NULL,
  "kind" text NOT NULL,
  "direct_pair_key" text UNIQUE,
  "title" text,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "owner_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "last_message_at" timestamp with time zone,
  "last_message_preview" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX "conversations_last_message_idx"
  ON "conversations" ("last_message_at" DESC NULLS LAST);

CREATE TABLE "conversation_participants" (
  "conversation_id" uuid NOT NULL REFERENCES "conversations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" text DEFAULT 'member' NOT NULL,
  "membership_state" text DEFAULT 'active' NOT NULL,
  "muted_until" timestamp with time zone,
  "archived_at" timestamp with time zone,
  "last_read_message_id" uuid,
  "last_read_at" timestamp with time zone,
  "history_visible_from" timestamp with time zone DEFAULT now() NOT NULL,
  "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("conversation_id", "user_id")
);

CREATE INDEX "conversation_participants_user_idx"
  ON "conversation_participants" ("user_id", "membership_state", "archived_at");

CREATE TABLE "conversation_messages" (
  "id" uuid PRIMARY KEY NOT NULL,
  "conversation_id" uuid NOT NULL REFERENCES "conversations"("id") ON DELETE CASCADE,
  "sender_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "reply_to_message_id" uuid,
  "body" text DEFAULT '' NOT NULL,
  "spoiler_protected" boolean DEFAULT false NOT NULL,
  "structured_object_json" jsonb,
  "origin_kind" text DEFAULT 'local' NOT NULL,
  "origin_ref_json" jsonb,
  "pinned_at" timestamp with time zone,
  "pinned_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "edited_at" timestamp with time zone,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX "conversation_messages_conv_created_idx"
  ON "conversation_messages" ("conversation_id", "created_at" DESC, "id" DESC);

CREATE INDEX "conversation_messages_fts_idx"
  ON "conversation_messages" USING GIN (to_tsvector('simple', "body"))
  WHERE "deleted_at" IS NULL;

CREATE TABLE "conversation_message_reactions" (
  "message_id" uuid NOT NULL REFERENCES "conversation_messages"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "emoji" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("message_id", "user_id", "emoji")
);

CREATE TABLE "conversation_polls" (
  "id" uuid PRIMARY KEY NOT NULL,
  "conversation_id" uuid NOT NULL REFERENCES "conversations"("id") ON DELETE CASCADE,
  "message_id" uuid NOT NULL REFERENCES "conversation_messages"("id") ON DELETE CASCADE,
  "question" text NOT NULL,
  "options_json" jsonb NOT NULL,
  "allows_multiple" boolean DEFAULT false NOT NULL,
  "closes_at" timestamp with time zone,
  "closed_at" timestamp with time zone,
  "created_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "conversation_polls_message_uidx"
  ON "conversation_polls" ("message_id");

CREATE TABLE "conversation_poll_votes" (
  "poll_id" uuid NOT NULL REFERENCES "conversation_polls"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "option_index" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("poll_id", "user_id", "option_index")
);

CREATE TABLE "conversation_experience_links" (
  "id" uuid PRIMARY KEY NOT NULL,
  "conversation_id" uuid NOT NULL REFERENCES "conversations"("id") ON DELETE CASCADE,
  "experience_kind" text NOT NULL,
  "experience_id" uuid NOT NULL,
  "created_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "conversation_experience_links_uidx"
  ON "conversation_experience_links" ("conversation_id", "experience_kind", "experience_id");

CREATE TABLE "user_messaging_preferences" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "dm_policy" text DEFAULT 'followers' NOT NULL,
  "group_invite_policy" text DEFAULT 'friends' NOT NULL,
  "read_receipts_enabled" boolean DEFAULT true NOT NULL,
  "typing_indicators_enabled" boolean DEFAULT true NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
