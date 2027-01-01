ALTER TABLE "goals"
  ADD COLUMN IF NOT EXISTS "recurrence_kind" text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "recurrence_interval" integer,
  ADD COLUMN IF NOT EXISTS "timezone" text NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS "count_mode" text NOT NULL DEFAULT 'distinct_works',
  ADD COLUMN IF NOT EXISTS "goal_mode" text NOT NULL DEFAULT 'personal',
  ADD COLUMN IF NOT EXISTS "federate_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_participants" (
  "id" uuid PRIMARY KEY NOT NULL,
  "goal_id" uuid NOT NULL REFERENCES "goals"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" text NOT NULL DEFAULT 'participant',
  "joined_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "goal_participants_goal_user_idx"
  ON "goal_participants" ("goal_id", "user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "goal_milestone_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "goal_id" uuid NOT NULL REFERENCES "goals"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "period_key" text NOT NULL,
  "milestone" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "goal_milestone_events_unique_idx"
  ON "goal_milestone_events" ("goal_id", "user_id", "period_key", "milestone");
