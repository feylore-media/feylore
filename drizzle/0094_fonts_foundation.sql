CREATE TYPE "public"."font_family_source" AS ENUM('built_in', 'uploaded');
--> statement-breakpoint
CREATE TYPE "public"."font_family_status" AS ENUM('active', 'disabled');
--> statement-breakpoint
CREATE TABLE "font_families" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"internal_name" text NOT NULL,
	"display_label" text NOT NULL,
	"category" text NOT NULL,
	"source" "font_family_source" NOT NULL,
	"status" "font_family_status" DEFAULT 'active' NOT NULL,
	"css_family" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "font_families_slug_unique" UNIQUE("slug"),
	CONSTRAINT "font_families_css_family_unique" UNIQUE("css_family"),
	CONSTRAINT "font_families_category_check" CHECK ("font_families"."category" IN ('serif','sans-serif','monospace','display','handwriting','other'))
);
--> statement-breakpoint
CREATE TABLE "font_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"checksum" text NOT NULL,
	"file_id" uuid,
	"builtin_asset_key" text,
	"format" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "font_files_checksum_unique" UNIQUE("checksum"),
	CONSTRAINT "font_files_builtin_asset_key_unique" UNIQUE("builtin_asset_key"),
	CONSTRAINT "font_files_format_check" CHECK ("font_files"."format" IN ('woff2','woff','ttf','otf')),
	CONSTRAINT "font_files_source_check" CHECK (("font_files"."file_id" IS NOT NULL AND "font_files"."builtin_asset_key" IS NULL) OR ("font_files"."file_id" IS NULL AND "font_files"."builtin_asset_key" IS NOT NULL)),
	CONSTRAINT "font_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "font_faces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"font_file_id" uuid NOT NULL,
	"weight_min" integer NOT NULL,
	"weight_max" integer NOT NULL,
	"style" text DEFAULT 'normal' NOT NULL,
	"stretch" integer DEFAULT 100 NOT NULL,
	"is_variable" boolean DEFAULT false NOT NULL,
	"axes" jsonb,
	"postscript_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "font_faces_family_weight_style_key" UNIQUE("family_id","weight_min","weight_max","style"),
	CONSTRAINT "font_faces_style_check" CHECK ("font_faces"."style" IN ('normal','italic','oblique')),
	CONSTRAINT "font_faces_weight_check" CHECK ("font_faces"."weight_min" >= 1 AND "font_faces"."weight_max" <= 1000 AND "font_faces"."weight_min" <= "font_faces"."weight_max"),
	CONSTRAINT "font_faces_family_id_font_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."font_families"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "font_faces_font_file_id_font_files_id_fk" FOREIGN KEY ("font_file_id") REFERENCES "public"."font_files"("id") ON DELETE restrict ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "font_contributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"face_id" uuid NOT NULL,
	"contributor_user_id" uuid,
	"kind" text NOT NULL,
	"batch_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "font_contributions_kind_check" CHECK ("font_contributions"."kind" IN ('administrator','user')),
	CONSTRAINT "font_contributions_face_id_font_faces_id_fk" FOREIGN KEY ("face_id") REFERENCES "public"."font_faces"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "font_contributions_contributor_user_id_users_id_fk" FOREIGN KEY ("contributor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "user_reader_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"typography" jsonb,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_reader_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "user_work_reader_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"work_type" text NOT NULL,
	"work_id" text NOT NULL,
	"preferences" jsonb DEFAULT '{}' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_work_reader_prefs_unique" UNIQUE("user_id","work_type","work_id"),
	CONSTRAINT "user_work_reader_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX "font_families_source_status" ON "font_families" USING btree ("source","status");
--> statement-breakpoint
CREATE INDEX "font_faces_family_idx" ON "font_faces" USING btree ("family_id");
--> statement-breakpoint
CREATE INDEX "font_contributions_face_idx" ON "font_contributions" USING btree ("face_id");
--> statement-breakpoint
CREATE INDEX "font_contributions_batch_idx" ON "font_contributions" USING btree ("batch_id");
--> statement-breakpoint
CREATE INDEX "user_work_reader_prefs_user_idx" ON "user_work_reader_preferences" USING btree ("user_id");
