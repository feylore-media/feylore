ALTER TABLE ingestion_groups DROP CONSTRAINT ingestion_groups_module_check;
--> statement-breakpoint
ALTER TABLE ingestion_groups ADD CONSTRAINT ingestion_groups_module_check CHECK (module IN ('books','comics','audiobooks','music','movies','tv','podcasts','ttrpg'));
