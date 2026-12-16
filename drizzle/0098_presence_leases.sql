ALTER TABLE "presence_sessions" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "presence_sessions_expires_idx" ON "presence_sessions" ("ended_at", "expires_at");
