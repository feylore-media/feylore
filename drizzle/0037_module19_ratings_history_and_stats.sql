-- Module 19 (D-3 / D-4): Forward-only rating history & independent descriptive experience attributes.
CREATE TABLE IF NOT EXISTS "user_rating_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "event_type" text NOT NULL,
  "rating" double precision,
  "canonical_score" double precision,
  "source_scale" text,
  "source_value" double precision,
  "template_id" uuid,
  "template_revision_id" uuid,
  "criteria_scores_json" jsonb,
  "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  "note" text,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_rating_events_subject_idx"
  ON "user_rating_events" ("user_id", "subject_type", "subject_id", "recorded_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_rating_events_user_recorded_idx"
  ON "user_rating_events" ("user_id", "recorded_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_experience_attributes" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "attribute_key" text NOT NULL,
  "attribute_label" text NOT NULL,
  "value_number" double precision,
  "value_text" text,
  "scale_max" integer,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_experience_attr_unique"
  ON "user_experience_attributes" ("user_id", "subject_type", "subject_id", "attribute_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_experience_attr_user_idx"
  ON "user_experience_attributes" ("user_id", "subject_type");
--> statement-breakpoint
-- Seed forward-only initial rating events from genuine existing user_ratings rows (do not fabricate pre-migration edits).
INSERT INTO "user_rating_events" (
  "id",
  "user_id",
  "subject_type",
  "subject_id",
  "event_type",
  "rating",
  "canonical_score",
  "source_scale",
  "source_value",
  "recorded_at"
)
SELECT
  gen_random_uuid(),
  r."user_id",
  r."subject_type",
  r."subject_id",
  'initial',
  r."rating",
  COALESCE(r."canonical_score", r."rating" * 20),
  r."source_scale",
  COALESCE(r."source_value", r."rating"),
  r."created_at"
FROM "user_ratings" r
WHERE NOT EXISTS (
  SELECT 1 FROM "user_rating_events" e
  WHERE e."user_id" = r."user_id"
    AND e."subject_type" = r."subject_type"
    AND e."subject_id" = r."subject_id"
);
