CREATE TABLE IF NOT EXISTS "universe_profiles" (
	"shelf_id" uuid PRIMARY KEY NOT NULL REFERENCES "shelves"("id") ON DELETE cascade,
	"portable_id" text,
	"tagline" text,
	"alternate_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hero_file_id" uuid REFERENCES "files"("id") ON DELETE set null,
	"hero_source_url" text,
	"hero_attribution" text,
	"emblem_file_id" uuid REFERENCES "files"("id") ON DELETE set null,
	"emblem_source_url" text,
	"emblem_attribution" text,
	"accent_color" text,
	"default_tab" text DEFAULT 'overview' NOT NULL,
	"default_order_id" uuid REFERENCES "media_orders"("id") ON DELETE set null,
	"navigation_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"overview_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"featured_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"featured_shelf_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"featured_playlists" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_profiles_accent_check" CHECK ("accent_color" IS NULL OR "accent_color" ~ '^#[0-9A-Fa-f]{6}$'),
	CONSTRAINT "universe_profiles_default_tab_check" CHECK ("default_tab" IN ('overview', 'collection', 'orders', 'world', 'community'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "universe_profiles_portable_id_idx" ON "universe_profiles" USING btree ("portable_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "universe_profiles_hero_file_idx" ON "universe_profiles" USING btree ("hero_file_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "universe_profiles_emblem_file_idx" ON "universe_profiles" USING btree ("emblem_file_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "universe_maps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"shelf_id" uuid NOT NULL REFERENCES "shelves"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"description" text,
	"map_type" text DEFAULT 'world' NOT NULL,
	"region" text,
	"continuity" text,
	"file_id" uuid REFERENCES "files"("id") ON DELETE set null,
	"source_url" text,
	"attribution" text,
	"spoiler_note" text,
	"is_featured" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_maps_type_check" CHECK ("map_type" IN ('world', 'regional', 'city', 'star_chart', 'schematic', 'other'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "universe_maps_shelf_sort_idx" ON "universe_maps" USING btree ("shelf_id", "sort_order", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "universe_maps_file_idx" ON "universe_maps" USING btree ("file_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "universe_resources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"shelf_id" uuid NOT NULL REFERENCES "shelves"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"description" text,
	"resource_type" text DEFAULT 'wiki' NOT NULL,
	"url" text NOT NULL,
	"attribution" text,
	"is_featured" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_resources_type_check" CHECK ("resource_type" IN ('official', 'wiki', 'lore', 'guide', 'companion', 'soundtrack', 'other'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "universe_resources_shelf_sort_idx" ON "universe_resources" USING btree ("shelf_id", "sort_order", "id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "universe_contributions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"shelf_id" uuid NOT NULL REFERENCES "shelves"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"title" text,
	"body" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	"external_title" text,
	"external_url" text,
	"locator_label" text,
	"spoiler_subject_type" text,
	"spoiler_subject_id" text,
	"spoiler_warning" text,
	"is_featured" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_contributions_kind_check" CHECK ("kind" IN ('recommendation', 'suggested_addition', 'quote', 'highlight', 'bookmark', 'video_moment'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "universe_contributions_shelf_idx" ON "universe_contributions" USING btree ("shelf_id", "is_featured", "created_at", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "universe_contributions_user_idx" ON "universe_contributions" USING btree ("user_id", "created_at");
