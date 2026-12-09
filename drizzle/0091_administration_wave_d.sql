ALTER TABLE audit_events ADD COLUMN outcome text NOT NULL DEFAULT 'recorded' CHECK(outcome IN ('recorded','success','denied','failure'));
--> statement-breakpoint
CREATE INDEX audit_events_page ON audit_events(created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX audit_events_actor_page ON audit_events(actor_user_id,created_at DESC,id DESC);
