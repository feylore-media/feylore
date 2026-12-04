ALTER TABLE ingestion_groups DROP CONSTRAINT ingestion_groups_module_check;
--> statement-breakpoint
ALTER TABLE ingestion_groups ADD CONSTRAINT ingestion_groups_module_check CHECK(module IN ('audiobooks','music','movies','tv'));
--> statement-breakpoint
ALTER TABLE ingestion_group_members DROP CONSTRAINT ingestion_group_members_role_check;
--> statement-breakpoint
ALTER TABLE ingestion_group_members ADD CONSTRAINT ingestion_group_members_role_check CHECK(role IN ('content','artwork','metadata','grouping','playlist','subtitle'));
