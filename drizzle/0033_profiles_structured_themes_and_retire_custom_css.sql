ALTER TABLE "user_profiles" DROP COLUMN IF EXISTS "custom_css";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_recommendations_pending_unique_idx"
ON "social_recommendations" ("sender_user_id", "recipient_user_id", "target_type", "target_id")
WHERE "state" = 'pending';
