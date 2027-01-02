-- Module 18 (Challenges, Achievements & Shared Taxonomy Foundations)

-- 1. Shared metadata taxonomy extensions (genres, tags, moods, themes) + structured countries
ALTER TABLE "metadata_vocabulary_terms"
  DROP CONSTRAINT IF EXISTS "metadata_vocabulary_terms_kind_check";
--> statement-breakpoint
ALTER TABLE "metadata_vocabulary_terms"
  ADD CONSTRAINT "metadata_vocabulary_terms_kind_check"
  CHECK ("kind" IN ('genre', 'tag', 'mood', 'theme'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subject_taxonomy_terms" (
  "id" uuid PRIMARY KEY NOT NULL,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "term_id" uuid NOT NULL REFERENCES "metadata_vocabulary_terms"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "provenance" text NOT NULL DEFAULT 'provider',
  "source_provider" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "subject_taxonomy_terms_kind_check" CHECK ("kind" IN ('genre', 'tag', 'mood', 'theme'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "subject_taxonomy_terms_unique"
  ON "subject_taxonomy_terms" ("subject_type", "subject_id", "term_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subject_taxonomy_terms_subject_idx"
  ON "subject_taxonomy_terms" ("subject_type", "subject_id", "kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subject_taxonomy_terms_term_idx"
  ON "subject_taxonomy_terms" ("term_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subject_countries" (
  "id" uuid PRIMARY KEY NOT NULL,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "country_code" text NOT NULL,
  "country_name" text NOT NULL,
  "provenance" text NOT NULL DEFAULT 'provider',
  "source_provider" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "subject_countries_unique"
  ON "subject_countries" ("subject_type", "subject_id", "country_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subject_countries_subject_idx"
  ON "subject_countries" ("subject_type", "subject_id");
--> statement-breakpoint

-- 2. Challenge templates & revisioning (Wave 18.2)
CREATE TABLE IF NOT EXISTS "challenge_templates" (
  "id" uuid PRIMARY KEY NOT NULL,
  "creator_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "slug" text NOT NULL UNIQUE,
  "title" text NOT NULL,
  "description" text,
  "format" "challenge_format" NOT NULL DEFAULT 'simple',
  "visibility" text NOT NULL DEFAULT 'private',
  "current_revision" integer NOT NULL DEFAULT 1,
  "definition_json" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "challenge_templates_visibility_check" CHECK ("visibility" IN ('private', 'app', 'public'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "challenge_templates_creator_idx"
  ON "challenge_templates" ("creator_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "challenge_templates_visibility_idx"
  ON "challenge_templates" ("visibility");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "challenge_template_revisions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "template_id" uuid NOT NULL REFERENCES "challenge_templates"("id") ON DELETE CASCADE,
  "revision" integer NOT NULL,
  "changelog" text,
  "definition_json" jsonb NOT NULL,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "challenge_template_revisions_unique"
  ON "challenge_template_revisions" ("template_id", "revision");
--> statement-breakpoint

-- 3. Challenges, objectives, participants & objective assignments (Wave 18.1 & 18.4)
ALTER TABLE "challenges"
  ADD COLUMN IF NOT EXISTS "participation_mode" text NOT NULL DEFAULT 'shared_individual',
  ADD COLUMN IF NOT EXISTS "exclusivity_mode" text NOT NULL DEFAULT 'allow_reuse',
  ADD COLUMN IF NOT EXISTS "competition_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "template_id" uuid REFERENCES "challenge_templates"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "template_revision" integer,
  ADD COLUMN IF NOT EXISTS "source_order_id" uuid REFERENCES "media_orders"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "source_scope_type" text,
  ADD COLUMN IF NOT EXISTS "source_scope_id" text;
--> statement-breakpoint
ALTER TABLE "challenge_objectives"
  ADD COLUMN IF NOT EXISTS "allow_manual_verification" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "require_organizer_verification" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "challenge_participants"
  ADD COLUMN IF NOT EXISTS "leaderboard_opt_in" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "team_name" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "challenge_objective_assignments" (
  "id" uuid PRIMARY KEY NOT NULL,
  "challenge_id" uuid NOT NULL REFERENCES "challenges"("id") ON DELETE CASCADE,
  "objective_id" uuid NOT NULL REFERENCES "challenge_objectives"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_type" text NOT NULL,
  "work_id" text NOT NULL,
  "occurrence_id" uuid REFERENCES "consumption_occurrences"("id") ON DELETE SET NULL,
  "pinned" boolean NOT NULL DEFAULT false,
  "verification_status" text NOT NULL DEFAULT 'auto_verified',
  "verified_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "provenance_note" text,
  "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "challenge_obj_assign_verif_check" CHECK ("verification_status" IN ('auto_verified', 'user_reported', 'organizer_verified', 'pending_review'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "challenge_obj_assign_unique"
  ON "challenge_objective_assignments" ("challenge_id", "user_id", "objective_id", "work_type", "work_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "challenge_obj_assign_user_idx"
  ON "challenge_objective_assignments" ("challenge_id", "user_id");
--> statement-breakpoint

-- 4. Achievements expansions (Wave 18.3: revisions, soft revocation, tiers, repeatables, seasonal, hidden, collections, showcase)
ALTER TABLE "achievement_definitions"
  ADD COLUMN IF NOT EXISTS "revision" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "tier_mode" text NOT NULL DEFAULT 'single',
  ADD COLUMN IF NOT EXISTS "tiers_json" jsonb,
  ADD COLUMN IF NOT EXISTS "repeatable" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "hidden" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "seasonal_starts_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "seasonal_ends_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "collection_key" text,
  ADD COLUMN IF NOT EXISTS "rule_json" jsonb;
--> statement-breakpoint
ALTER TABLE "user_achievements"
  ADD COLUMN IF NOT EXISTS "definition_revision" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "tier" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "repeat_index" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'earned',
  ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "revoked_reason" text,
  ADD COLUMN IF NOT EXISTS "hidden_by_user" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "showcased" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "showcase_order" integer;
--> statement-breakpoint
DROP INDEX IF EXISTS "user_achievement_definition_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_achievement_grant_unique"
  ON "user_achievements" ("user_id", "achievement_definition_id", "tier", "repeat_index");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_achievement_showcase_idx"
  ON "user_achievements" ("user_id", "showcased", "showcase_order")
  WHERE "showcased" = true AND "status" = 'earned' AND "hidden_by_user" = false;
