CREATE TABLE IF NOT EXISTS "shelf_mirrors" (
  "shelf_id" uuid PRIMARY KEY NOT NULL REFERENCES "shelves"("id") ON DELETE CASCADE,
  "source_shelf_id" uuid REFERENCES "shelves"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "shelf_mirrors_not_self_check" CHECK ("shelf_id" <> "source_shelf_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shelf_mirrors_source_idx" ON "shelf_mirrors" ("source_shelf_id");
