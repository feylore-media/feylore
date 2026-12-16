CREATE TABLE "shelf_relationships" (
	"parent_shelf_id" uuid NOT NULL,
	"child_shelf_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shelf_relationships_pkey" PRIMARY KEY("parent_shelf_id","child_shelf_id"),
	CONSTRAINT "shelf_relationships_not_self_check" CHECK ("parent_shelf_id" <> "child_shelf_id")
);
--> statement-breakpoint
ALTER TABLE "shelf_relationships" ADD CONSTRAINT "shelf_relationships_parent_shelf_id_shelves_id_fk" FOREIGN KEY ("parent_shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "shelf_relationships" ADD CONSTRAINT "shelf_relationships_child_shelf_id_shelves_id_fk" FOREIGN KEY ("child_shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "shelf_relationships_parent_order_idx" ON "shelf_relationships" USING btree ("parent_shelf_id","sort_order","child_shelf_id");
--> statement-breakpoint
CREATE INDEX "shelf_relationships_child_idx" ON "shelf_relationships" USING btree ("child_shelf_id");
