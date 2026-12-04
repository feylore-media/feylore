CREATE TYPE "public"."media_order_type" AS ENUM('publication', 'release', 'chronological', 'recommended', 'completionist', 'custom');--> statement-breakpoint
CREATE TYPE "public"."media_order_resolution" AS ENUM('resolved', 'unresolved', 'unavailable');--> statement-breakpoint
CREATE TABLE "media_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"current_revision_number" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "media_order_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"type" "media_order_type" DEFAULT 'custom' NOT NULL,
	"source" jsonb,
	"continuity" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "media_order_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"stable_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "media_order_revision_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"revision_id" uuid NOT NULL,
	"order_entry_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"content" jsonb NOT NULL,
	"resolution" "media_order_resolution" DEFAULT 'unresolved' NOT NULL,
	"resolved_subject_type" text,
	"resolved_subject_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "media_order_grants" (
	"order_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"can_edit" boolean DEFAULT true NOT NULL,
	CONSTRAINT "media_order_grants_order_id_user_id_pk" PRIMARY KEY("order_id","user_id")
);--> statement-breakpoint
CREATE TABLE "shelf_orders" (
	"shelf_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shelf_orders_shelf_id_order_id_pk" PRIMARY KEY("shelf_id","order_id")
);--> statement-breakpoint
CREATE TABLE "club_orders" (
	"club_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_orders_club_id_order_id_pk" PRIMARY KEY("club_id","order_id")
);--> statement-breakpoint
ALTER TABLE "media_orders" ADD CONSTRAINT "media_orders_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_revisions" ADD CONSTRAINT "media_order_revisions_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_revisions" ADD CONSTRAINT "media_order_revisions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_entries" ADD CONSTRAINT "media_order_entries_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_revision_entries" ADD CONSTRAINT "media_order_revision_entries_revision_id_media_order_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."media_order_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_revision_entries" ADD CONSTRAINT "media_order_revision_entries_order_entry_id_media_order_entries_id_fk" FOREIGN KEY ("order_entry_id") REFERENCES "public"."media_order_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_grants" ADD CONSTRAINT "media_order_grants_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_grants" ADD CONSTRAINT "media_order_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_orders" ADD CONSTRAINT "shelf_orders_shelf_id_shelves_id_fk" FOREIGN KEY ("shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_orders" ADD CONSTRAINT "shelf_orders_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_orders" ADD CONSTRAINT "shelf_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_orders" ADD CONSTRAINT "club_orders_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_orders" ADD CONSTRAINT "club_orders_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_orders" ADD CONSTRAINT "club_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_orders_owner_idx" ON "media_orders" USING btree ("owner_user_id","archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "media_order_revision_number_unique" ON "media_order_revisions" USING btree ("order_id","revision_number");--> statement-breakpoint
CREATE INDEX "media_order_revisions_order_idx" ON "media_order_revisions" USING btree ("order_id","revision_number");--> statement-breakpoint
CREATE UNIQUE INDEX "media_order_entry_stable_id_unique" ON "media_order_entries" USING btree ("order_id","stable_id");--> statement-breakpoint
CREATE INDEX "media_order_entries_order_idx" ON "media_order_entries" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_order_revision_entry_position_unique" ON "media_order_revision_entries" USING btree ("revision_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "media_order_revision_entry_unique" ON "media_order_revision_entries" USING btree ("revision_id","order_entry_id");--> statement-breakpoint
CREATE INDEX "media_order_revision_entries_entry_idx" ON "media_order_revision_entries" USING btree ("order_entry_id");--> statement-breakpoint
CREATE INDEX "media_order_grants_user_idx" ON "media_order_grants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "shelf_orders_order_idx" ON "shelf_orders" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "club_orders_order_idx" ON "club_orders" USING btree ("order_id");