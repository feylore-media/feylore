CREATE INDEX IF NOT EXISTS "shelves_owner_idx" ON "shelves" ("owner_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shelves_visibility_idx" ON "shelves" ("visibility");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shelves_kind_name_id_idx" ON "shelves" ("kind", lower("name"), "id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shelf_items_shelf_sort_idx" ON "shelf_items" ("shelf_id", "sort_order");
