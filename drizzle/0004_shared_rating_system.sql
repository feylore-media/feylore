ALTER TABLE "user_ratings" ALTER COLUMN "rating" TYPE double precision USING "rating"::double precision;
--> statement-breakpoint
ALTER TABLE "user_ratings" ADD COLUMN IF NOT EXISTS "canonical_score" double precision;
--> statement-breakpoint
ALTER TABLE "user_ratings" ADD COLUMN IF NOT EXISTS "source_scale" text NOT NULL DEFAULT '5_star_half';
--> statement-breakpoint
ALTER TABLE "user_ratings" ADD COLUMN IF NOT EXISTS "source_value" double precision;
--> statement-breakpoint
ALTER TABLE "user_ratings" ADD COLUMN IF NOT EXISTS "external_provenance_json" jsonb;
--> statement-breakpoint
ALTER TABLE "user_ratings" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone NOT NULL DEFAULT now();
--> statement-breakpoint
UPDATE "user_ratings" SET "canonical_score" = "rating" * 20, "source_value" = "rating" WHERE "canonical_score" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rating_templates" (
  "id" uuid PRIMARY KEY NOT NULL,
  "owner_user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "module_id" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "is_default" boolean NOT NULL DEFAULT false,
  "current_revision_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rating_templates_owner_module_idx" ON "rating_templates" ("owner_user_id", "module_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rating_template_revisions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "template_id" uuid NOT NULL REFERENCES "rating_templates"("id") ON DELETE CASCADE,
  "version_number" integer NOT NULL,
  "criteria_json" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rating_template_revision_version_unique" ON "rating_template_revisions" ("template_id", "version_number");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_advanced_ratings" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "template_id" uuid NOT NULL REFERENCES "rating_templates"("id") ON DELETE RESTRICT,
  "template_revision_id" uuid NOT NULL REFERENCES "rating_template_revisions"("id") ON DELETE RESTRICT,
  "criteria_scores_json" jsonb NOT NULL,
  "calculated_canonical_score" double precision NOT NULL,
  "manual_override_canonical_score" double precision,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_advanced_rating_unique" ON "user_advanced_ratings" ("user_id", "subject_type", "subject_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_advanced_ratings_subject_idx" ON "user_advanced_ratings" ("subject_type", "subject_id");
