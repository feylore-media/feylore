-- Safely close any pre-existing duplicate open sessions per (user_id, source, source_instance)
-- before creating the partial unique index on populated databases.
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY user_id, source, source_instance
           ORDER BY last_engaged_at DESC, id DESC
         ) AS rn
  FROM presence_sessions
  WHERE ended_at IS NULL AND source_instance IS NOT NULL
)
UPDATE presence_sessions
SET ended_at = COALESCE(expires_at, last_engaged_at, now()),
    updated_at = now()
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS "presence_sessions_active_source_uidx"
  ON "presence_sessions" ("user_id", "source", "source_instance")
  WHERE ("ended_at" IS NULL AND "source_instance" IS NOT NULL);

CREATE TABLE IF NOT EXISTS "user_presence_state" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "availability_mode" text DEFAULT 'auto' NOT NULL,
  "custom_status_text" text,
  "custom_status_emoji" text,
  "custom_status_expires_at" timestamp with time zone,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
