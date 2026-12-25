CREATE TABLE IF NOT EXISTS "connected_accounts" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider_key" text NOT NULL,
  "external_account_id" text,
  "external_username" text,
  "encrypted_credentials" text NOT NULL,
  "sync_preferences_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "social_publish_enabled" boolean DEFAULT false NOT NULL,
  "sync_cursors_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "last_synced_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "connected_accounts_status_check" CHECK ("status" IN ('active', 'paused', 'revoked', 'error'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "connected_accounts_user_provider_unique" ON "connected_accounts" ("user_id", "provider_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "connected_accounts_user_idx" ON "connected_accounts" ("user_id");
