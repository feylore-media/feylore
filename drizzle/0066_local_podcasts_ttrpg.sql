ALTER TABLE ingestion_groups DROP CONSTRAINT ingestion_groups_module_check;
--> statement-breakpoint
ALTER TABLE ingestion_groups ADD CONSTRAINT ingestion_groups_module_check CHECK(module IN ('audiobooks','music','movies','tv','podcasts','ttrpg'));
--> statement-breakpoint
ALTER TABLE ingestion_group_members DROP CONSTRAINT ingestion_group_members_role_check;
--> statement-breakpoint
ALTER TABLE ingestion_group_members ADD CONSTRAINT ingestion_group_members_role_check CHECK(role IN ('content','artwork','metadata','grouping','playlist','subtitle','show-artwork','asset'));
--> statement-breakpoint
ALTER TABLE podcast_shows ADD COLUMN local_owner_id uuid REFERENCES users(id) ON DELETE CASCADE;
--> statement-breakpoint
CREATE INDEX podcast_local_owner ON podcast_shows(local_owner_id,id) WHERE local_owner_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE podcast_episodes ADD COLUMN cover_file_id uuid REFERENCES files(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE TABLE ttrpg_publication_contexts (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 book_id varchar(6) NOT NULL REFERENCES books(id) ON DELETE CASCADE,
 library_id uuid NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
 resource_type text NOT NULL DEFAULT 'publication' CHECK(resource_type IN ('core-rulebook','adventure','supplement','setting','bestiary','map','handout','publication')),
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(metadata)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,book_id,library_id)
);
--> statement-breakpoint
CREATE INDEX ttrpg_context_library ON ttrpg_publication_contexts(user_id,library_id,resource_type,book_id);
