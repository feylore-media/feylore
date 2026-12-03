ALTER TABLE ingestion_transfer_intents
 ADD COLUMN cleanup_state text NOT NULL DEFAULT 'pending' CHECK(cleanup_state IN ('pending','completed','review')),
 ADD COLUMN retirement_state text NOT NULL DEFAULT 'retained' CHECK(retirement_state IN ('retained','pending','quarantined','retired','review')),
 ADD COLUMN retirement_path text,
 ADD COLUMN cleanup_reason text;
--> statement-breakpoint
CREATE INDEX ingestion_cleanup_pending ON ingestion_transfer_intents(cleanup_state,retirement_state) WHERE cleanup_state <> 'completed' OR retirement_state IN ('pending','quarantined');
