CREATE TABLE IF NOT EXISTS "order_entry_user_states" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "media_orders"("id") ON DELETE CASCADE,
  "entry_id" text NOT NULL,
  "state" text NOT NULL CHECK ("state" IN ('completed', 'skipped')),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "order_id", "entry_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_entry_user_states_order_user_idx"
  ON "order_entry_user_states" ("order_id", "user_id");
