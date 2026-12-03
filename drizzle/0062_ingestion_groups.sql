ALTER TABLE ingestion_groups
 ADD COLUMN owner_id uuid REFERENCES users(id),
 ADD COLUMN library_id uuid REFERENCES libraries(id),
 ADD COLUMN module text CHECK(module IN ('audiobooks','music')),
 ADD COLUMN source_scope text,
 ADD COLUMN group_key text,
 ADD COLUMN title text,
 ADD COLUMN definition jsonb,
 ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 ADD COLUMN state text NOT NULL DEFAULT 'collecting' CHECK(state IN ('collecting','ready','publishing','published','needs-review')),
 ADD COLUMN work_id text,
 ADD COLUMN expression_id uuid REFERENCES creative_work_expressions(id),
 ADD COLUMN manifestation_id uuid REFERENCES creative_work_manifestations(id),
 ADD COLUMN representation_id uuid REFERENCES representations(id),
 ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
CREATE UNIQUE INDEX ingestion_group_identity ON ingestion_groups(owner_id,library_id,module,source_scope,group_key);
--> statement-breakpoint
ALTER TABLE ingestion_group_members
 ADD COLUMN member_key text,
 ADD COLUMN role text NOT NULL DEFAULT 'content' CHECK(role IN ('content','artwork','metadata','grouping','playlist')),
 ADD COLUMN disc_number integer CHECK(disc_number>0),
 ADD COLUMN track_number integer CHECK(track_number>0);
--> statement-breakpoint
CREATE UNIQUE INDEX ingestion_group_member_key ON ingestion_group_members(group_id,member_key);
--> statement-breakpoint
CREATE UNIQUE INDEX ingestion_single_member_group ON ingestion_group_members(item_id);
--> statement-breakpoint
CREATE INDEX ingestion_group_readiness ON ingestion_groups(state,id);
